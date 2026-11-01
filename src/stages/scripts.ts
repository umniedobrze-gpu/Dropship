import fs from 'node:fs';
import { loadConfig, type Angle } from '../core/config.js';
import { paths } from '../core/paths.js';
import { state } from '../core/state.js';
import { logger } from '../core/logger.js';
import { emit } from '../core/events.js';
import { ErrorCode, PipelineError, errInfo } from '../core/errors.js';
import { writeJsonAtomic, readJson } from '../core/fsutil.js';
import { pool } from '../core/retry.js';
import { productBrief, type Product } from '../core/product.js';
import { runAgent, loadPrompt } from '../agents/runner.js';

const log = logger('etap1:skrypty');

export interface ScriptFile {
  numer: number;
  hook: string;
  tekst: string;
  liczba_slow: number;
  szacowany_czas_s: number;
  kat_narracji: string;
  kat_id: string;
  ocena_produktu?: unknown;
  walidacja: { poprawki: number; uwagi: string[] };
}

interface WriterOut { hook: string; tekst: string; ocena_produktu?: unknown }
interface ValidatorOut { zaakceptowany: boolean; problemy?: string[]; sugestie?: string[] }

export const angleFor = (n: number): Angle => {
  const angles = loadConfig().scripts.angles;
  return angles[(n - 1) % angles.length];
};

export const scriptPath = (p: string, n: number) => paths.out(p, 'scripts', `script_${n}.json`);

export const countWords = (t: string) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
// Polish voice-over pace ≈ 2.6 words/s (≈155 wpm).
const estSeconds = (words: number) => Math.round(words / 2.6);

const VISUAL_MARKERS = [
  /[\[\]\(\)\*#]/, /\p{Extended_Pictographic}/u,
  /(?<!\p{L})(na ekranie|w kadrze|kadr|ujęci[ea]|zbliżeni[ea]|scena|cięcie|b-roll|voice ?over|lektor:|narrator:|pokaż|pokazujemy|widzimy)(?!\p{L})/iu,
];

/** Cheap deterministic checks run before the LLM validator. */
export function staticChecks(text: string, product: Product, cfg = loadConfig().scripts): string[] {
  const issues: string[] = [];
  const words = countWords(text);
  if (words < cfg.minWords) issues.push(`Za krótki: ${words} słów, minimum ${cfg.minWords}.`);
  if (words > cfg.maxWords) issues.push(`Za długi: ${words} słów, maksimum ${cfg.maxWords}.`);
  for (const re of VISUAL_MARKERS) {
    const m = text.match(re);
    if (m) issues.push(`Wygląda na instrukcję wizualną lub znak nie do przeczytania: „${m[0]}”. Zostaw wyłącznie tekst mówiony.`);
  }
  const english = text.match(/(?<!\p{L})(one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|the|and|with|this|that|you|your|price|buy|now)(?!\p{L})/iu);
  if (english) issues.push(`Angielskie wtrącenie „${english[0]}” — lektor ma mówić wyłącznie po polsku.`);
  // Every number in the script must already exist in the product data.
  const source = productBrief(product).replace(/\s/g, '');
  for (const num of text.match(/\d+(?:[.,]\d+)?/g) ?? []) {
    if (!source.includes(num)) issues.push(`Liczba „${num}” nie występuje w danych produktu (zmyślony fakt?).`);
  }
  return issues;
}

async function writeOne(product: Product, n: number): Promise<ScriptFile> {
  const cfg = loadConfig();
  const angle = angleFor(n);
  const brief = productBrief(product);
  const system = loadPrompt('script-writer.system.md', { minWords: cfg.scripts.minWords, maxWords: cfg.scripts.maxWords });
  const validatorSystem = loadPrompt('script-validator.system.md');

  let revision = '';
  let lastIssues: string[] = [];
  let writer: WriterOut | null = null;
  let rewrites = 0;

  for (let attempt = 0; attempt <= cfg.scripts.maxRewrites; attempt++) {
    await state.step(product.id, n, 'script', { status: 'running', attempts: attempt + 1 });
    const r = await runAgent<WriterOut>({
      role: 'writer',
      meta: { product: product.id, video: n, attempt },
      name: `writer-${product.id}-${n}-a${attempt}`,
      systemPrompt: system,
      prompt: loadPrompt('script-writer.user.md', { product: brief, angleName: angle.name, angleHook: angle.hook, shopName: cfg.shopName, revision }),
      schema: { type: 'object', required: ['hook', 'tekst'], properties: { hook: { type: 'string' }, tekst: { type: 'string' }, ocena_produktu: { type: 'object' } } },
    });
    writer = r.data;
    if (!writer?.tekst || !writer?.hook) throw new PipelineError(ErrorCode.AGENT_OUTPUT, `Skrypt ${n}: brak pól hook/tekst`);
    writer.tekst = writer.tekst.trim();

    const issues = staticChecks(writer.tekst, product);
    // The 6th, lightweight agent: naturalness, no visual directions, no invented facts.
    const v = await runAgent<ValidatorOut>({
      role: 'validator',
      meta: { product: product.id, video: n, attempt },
      name: `validator-${product.id}-${n}-a${attempt}`,
      systemPrompt: validatorSystem,
      prompt: loadPrompt('script-validator.user.md', { product: brief, angleName: angle.name, text: writer.tekst }),
      schema: { type: 'object', required: ['zaakceptowany'], properties: { zaakceptowany: { type: 'boolean' }, problemy: { type: 'array', items: { type: 'string' } }, sugestie: { type: 'array', items: { type: 'string' } } } },
    });
    if (!v.data.zaakceptowany) issues.push(...(v.data.problemy ?? []), ...(v.data.sugestie ?? []).map((s) => `Sugestia: ${s}`));

    lastIssues = issues;
    emit('script.validation', { product: product.id, video: n, attempt, accepted: !issues.length, issues, words: countWords(writer.tekst) });
    rewrites = attempt;
    if (!issues.length) {
      log.ok(`Skrypt ${n} (${angle.name}) zaakceptowany po ${attempt} poprawkach, ${countWords(writer.tekst)} słów`);
      break;
    }
    log.warn(`Skrypt ${n} odrzucony (próba ${attempt + 1}): ${issues.join(' | ')}`);
    revision = `\nPOPRZEDNIA WERSJA ZOSTAŁA ODRZUCONA. Popraw ją, zachowując kąt narracji.\nPoprzedni tekst:\n"""\n${writer.tekst}\n"""\nProblemy do naprawienia:\n${issues.map((i) => `- ${i}`).join('\n')}\n`;
  }

  if (lastIssues.length)
    throw new PipelineError(ErrorCode.SCRIPT_INVALID, `Skrypt ${n} nie przeszedł walidacji po ${cfg.scripts.maxRewrites} poprawkach: ${lastIssues.join(' | ')}`, false);

  const words = countWords(writer!.tekst);
  return {
    numer: n,
    hook: writer!.hook.trim(),
    tekst: writer!.tekst,
    liczba_slow: words,
    szacowany_czas_s: estSeconds(words),
    kat_narracji: angle.name,
    kat_id: angle.id,
    ocena_produktu: writer!.ocena_produktu,
    walidacja: { poprawki: rewrites, uwagi: [] },
  };
}

export async function runScriptsStage(product: Product, nums: number[]): Promise<number[]> {
  const cfg = loadConfig();
  const todo = nums.filter((n) => {
    const s = state.video(product.id, n, angleFor(n).id).script;
    return !(s.status === 'done' && fs.existsSync(scriptPath(product.id, n)));
  });
  if (!todo.length) {
    log.info('Wszystkie skrypty już gotowe — pomijam (wznowienie).');
    return nums;
  }
  log.info(`Piszę ${todo.length} skryptów równolegle (${todo.map((n) => angleFor(n).name).join(', ')})`);

  const results = await pool(todo, cfg.agents.parallel, async (n) => {
    try {
      const s = await writeOne(product, n);
      writeJsonAtomic(scriptPath(product.id, n), s);
      await state.step(product.id, n, 'script', { status: 'done', path: scriptPath(product.id, n), error: undefined });
      await state.patchVideo(product.id, n, { angle: angleFor(n).id });
      return n;
    } catch (e) {
      const info = errInfo(e);
      log.error(`Skrypt ${n}: ${info.code} ${info.message}`);
      await state.step(product.id, n, 'script', { status: 'failed', error: info });
      throw e;
    }
  });
  // A fatal agent problem (no login, missing binary) affects all agents: surface it once.
  const fatal = results.find((r) => r.status === 'rejected' && r.reason instanceof PipelineError && r.reason.code === ErrorCode.AGENT_SPAWN);
  if (fatal && fatal.status === 'rejected') throw fatal.reason;
  return nums.filter((n) => state.video(product.id, n).script.status === 'done');
}

export const readScript = (p: string, n: number) => readJson<ScriptFile>(scriptPath(p, n));
