import fs from 'node:fs';
import path from 'node:path';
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
import { ctaScriptInstruction, ctaValidatorNote, ctaFactText } from '../core/cta.js';
import { voiceCatalog, voiceInstruction, resolveChoice, type ChosenVoice } from '../tts/voiceCatalog.js';

const log = logger('etap1:skrypty');

export interface ScriptFile {
  numer: number;
  hook: string;
  tekst: string;
  liczba_slow: number;
  liczba_znakow?: number;
  /** voice-over voice picked by the writer */
  glos?: ChosenVoice;
  szacowany_czas_s: number;
  kat_narracji: string;
  kat_id: string;
  ocena_produktu?: unknown;
  walidacja: { poprawki: number; uwagi: string[] };
  /** Redaktor viralowy: ocena 1–10 i informacja, czy skrypt został przez niego przepisany. */
  viral?: { ocena: number; przepisany: boolean; mocne_strony?: string[]; slabe_strony?: string[]; oryginal?: { hook: string; tekst: string; liczba_slow: number; szacowany_czas_s: number }; odrzucona_wersja?: { tekst: string; problemy: string[] } };
}

interface WriterOut { hook: string; tekst: string; ocena_produktu?: unknown; glos?: unknown }
interface ViralOut {
  oceny: Array<{ numer: number; ocena: number; mocne_strony?: string[]; slabe_strony?: string[]; nowy_hook?: string; nowy_tekst?: string }>;
  najlepszy?: number;
}
interface ValidatorOut { zaakceptowany: boolean; problemy?: string[]; sugestie?: string[] }

export const angleFor = (n: number): Angle => {
  const angles = loadConfig().scripts.angles;
  return angles[(n - 1) % angles.length];
};

/** Each of the writer agents can run on a different engine/model (e.g. ChatGPT and Gemini alternately). */
export function writerModel(n: number): string | undefined {
  const w = (loadConfig().agents.writers ?? []).filter((x) => typeof x === 'string');
  return w.length ? w[(n - 1) % w.length] || undefined : undefined;
}

export const scriptPath = (p: string, n: number) => paths.out(p, 'scripts', `script_${n}.json`);

export const countWords = (t: string) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
/** Script length in characters, spaces included (normalised whitespace). */
export const countChars = (t: string) => t.replace(/\s+/g, ' ').trim().length;
/** Length limits of a script (Ustawienia → Skrypty). */
export function lengthLimits() {
  const c = loadConfig().scripts;
  return { minChars: c.minChars ?? 280, maxChars: c.maxChars ?? 550, maxSeconds: c.maxSeconds ?? 30 };
}
// Polish voice-over pace ≈ 16 characters/s (incl. spaces).
const estSeconds = (chars: number) => Math.round(chars / 16);

const VISUAL_MARKERS = [
  /[\[\]\(\)\*#]/, /\p{Extended_Pictographic}/u,
  /(?<!\p{L})(na ekranie|w kadrze|kadr|ujęci[ea]|zbliżeni[ea]|scena|cięcie|b-roll|voice ?over|lektor:|narrator:|pokaż|pokazujemy|widzimy)(?!\p{L})/iu,
];

/** Cheap deterministic checks run before the LLM validator. */
export function staticChecks(text: string, product: Product): string[] {
  const issues: string[] = [];
  const { minChars, maxChars } = lengthLimits();
  const chars = countChars(text);
  if (chars < minChars) issues.push(`Za krótki: ${chars} znaków, minimum ${minChars} (ze spacjami).`);
  if (chars > maxChars) issues.push(`Za długi: ${chars} znaków, maksimum ${maxChars} (ze spacjami). Skróć do ${maxChars} znaków.`);
  for (const re of VISUAL_MARKERS) {
    const m = text.match(re);
    if (m) issues.push(`Wygląda na instrukcję wizualną lub znak nie do przeczytania: „${m[0]}”. Zostaw wyłącznie tekst mówiony.`);
  }
  const english = text.match(/(?<!\p{L})(two|three|four|five|six|seven|eight|nine|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|the|and|with|this|that|you|your|price|buy|now)(?!\p{L})/iu);
  if (english) issues.push(`Angielskie wtrącenie „${english[0]}” — lektor ma mówić wyłącznie po polsku.`);
  // Every number in the script must already exist in the product data.
  const source = (productBrief(product) + (loadConfig().shopName ?? '') + ctaFactText()).replace(/\s/g, '');
  for (const num of text.match(/\d+(?:[.,]\d+)?/g) ?? []) {
    if (!source.includes(num)) issues.push(`Liczba „${num}” nie występuje w danych produktu (zmyślony fakt?).`);
  }
  return issues;
}

const VALIDATOR_SCHEMA = { type: 'object', required: ['zaakceptowany'], properties: { zaakceptowany: { type: 'boolean' }, problemy: { type: 'array', items: { type: 'string' } }, sugestie: { type: 'array', items: { type: 'string' } } } };

/** Length rule appended to writer/editor prompts (also overrides an older word limit in an edited prompt). */
function lengthInstruction(): string {
  const { minChars, maxChars, maxSeconds } = lengthLimits();
  return `\n\nDŁUGOŚĆ — OBOWIĄZKOWO: tekst lektora ma od ${minChars} do ${maxChars} znaków ze spacjami (to maks. ${maxSeconds} sekund czytania). Policz znaki przed odpowiedzią. Krócej niż ${minChars} albo dłużej niż ${maxChars} znaków = skrypt odrzucony. Ta zasada zastępuje każdy inny limit długości podany wyżej.\n`;
}

/** Facts that are allowed although they are not in the product data. */
function validatorContext(): string {
  const shop = loadConfig().shopName?.trim();
  return `\n\nDOZWOLONE POZA DANYMI PRODUKTU (to NIE są zmyślone fakty, nie odrzucaj za nie):\n- nazwa sklepu w CTA${shop ? `: „${shop}”` : ''}\n- ogólne CTA typu „link w opisie”, „link w bio”, „sprawdź w sklepie”\n- opisowe nazywanie produktu zamiast jego nazwy handlowej (np. „lampka w kształcie księżyca”)\n${ctaValidatorNote()}`;
}

/**
 * Static checks + LLM validator for one text. `hard` = deterministic checks (length, invented numbers,
 * English, visual directions) that always block; `issues` = everything, incl. the LLM validator's notes.
 */
async function validateText(product: Product, n: number, text: string, attempt: number): Promise<{ issues: string[]; hard: string[] }> {
  const angle = angleFor(n);
  const hard = staticChecks(text, product);
  const issues = [...hard];
  const v = await runAgent<ValidatorOut>({
    role: 'validator',
    meta: { product: product.id, video: n, attempt },
    name: `validator-${product.id}-${n}-a${attempt}`,
    systemPrompt: loadPrompt('script-validator.system.md'),
    prompt: loadPrompt('script-validator.user.md', { product: productBrief(product), angleName: angle.name, text }) + validatorContext(),
    schema: VALIDATOR_SCHEMA,
  });
  if (!v.data.zaakceptowany) issues.push(...(v.data.problemy ?? []), ...(v.data.sugestie ?? []).map((s) => `Sugestia: ${s}`));
  return { issues, hard };
}

/** After the last attempt: only the deterministic checks block (unless scripts.strictValidation). */
const blocking = (r: { issues: string[]; hard: string[] }) => (loadConfig().scripts.strictValidation ? r.issues : r.hard);

async function writeOne(product: Product, n: number): Promise<ScriptFile> {
  const cfg = loadConfig();
  const catalog = await voiceCatalog();
  const angle = angleFor(n);
  const brief = productBrief(product);
  const system =
    loadPrompt('script-writer.system.md', { ...lengthLimits(), minWords: lengthLimits().minChars, maxWords: lengthLimits().maxChars }) +
    lengthInstruction() +
    '\n\nNAZWA PRODUKTU: jeśli nazwa handlowa jest niezręczna do odmiany (np. „Lampka księżyc 3D”), nie odmieniaj jej na siłę — opisz produkt naturalnie, np. „lampka w kształcie księżyca”.\n' +
    ctaScriptInstruction() +
    (catalog ? voiceInstruction(catalog) : '');

  let revision = '';
  let last = { issues: [] as string[], hard: [] as string[] };
  let writer: WriterOut | null = null;
  let rewrites = 0;
  let lastGlos: unknown;

  for (let attempt = 0; attempt <= cfg.scripts.maxRewrites; attempt++) {
    await state.step(product.id, n, 'script', { status: 'running', attempts: attempt + 1 });
    const r = await runAgent<WriterOut>({
      role: 'writer',
      model: writerModel(n),
      meta: { product: product.id, video: n, attempt },
      name: `writer-${product.id}-${n}-a${attempt}`,
      systemPrompt: system,
      prompt: loadPrompt('script-writer.user.md', { product: brief, angleName: angle.name, angleHook: angle.hook, shopName: cfg.shopName, revision }),
      schema: { type: 'object', required: ['hook', 'tekst'], properties: { hook: { type: 'string' }, tekst: { type: 'string' }, ocena_produktu: { type: 'object' }, glos: { type: 'object' } } },
    });
    writer = r.data;
    if (!writer?.tekst || !writer?.hook) throw new PipelineError(ErrorCode.AGENT_OUTPUT, `Skrypt ${n}: brak pól hook/tekst`);
    if (writer.glos) lastGlos = writer.glos;
    writer.tekst = writer.tekst.trim();

    // The 6th, lightweight agent: naturalness, no visual directions, no invented facts.
    last = await validateText(product, n, writer.tekst, attempt);
    const issues = last.issues;

    emit('script.validation', { product: product.id, video: n, attempt, accepted: !issues.length, issues, words: countWords(writer.tekst), chars: countChars(writer.tekst) });
    rewrites = attempt;
    if (!issues.length) {
      log.ok(`Skrypt ${n} (${angle.name}) zaakceptowany po ${attempt} poprawkach, ${countChars(writer.tekst)} znaków`);
      break;
    }
    log.warn(`Skrypt ${n} odrzucony (próba ${attempt + 1}): ${issues.join(' | ')}`);
    revision = `\nPOPRZEDNIA WERSJA ZOSTAŁA ODRZUCONA. Popraw ją, zachowując kąt narracji.\nPoprzedni tekst:\n"""\n${writer.tekst}\n"""\nProblemy do naprawienia:\n${issues.map((i) => `- ${i}`).join('\n')}\n`;
  }

  if (blocking(last).length) {
    emit('script.failed', { product: product.id, video: n, issues: last.issues });
    throw new PipelineError(ErrorCode.SCRIPT_INVALID, `Skrypt ${n} nie przeszedł walidacji po ${cfg.scripts.maxRewrites} poprawkach: ${last.issues.join(' | ')}`, false);
  }
  if (last.issues.length) {
    // Only the LLM validator's notes are left: keep the film, record the notes, let the viral editor look at it.
    log.warn(`Skrypt ${n}: przyjęty z uwagami walidatora po ${cfg.scripts.maxRewrites} poprawkach (twarde testy przeszły).`);
    emit('script.validation', { product: product.id, video: n, attempt: cfg.scripts.maxRewrites, accepted: true, warned: true, issues: last.issues, words: countWords(writer!.tekst), chars: countChars(writer!.tekst) });
  }

  const words = countWords(writer!.tekst);
  return {
    numer: n,
    hook: writer!.hook.trim(),
    tekst: writer!.tekst,
    liczba_slow: words,
    liczba_znakow: countChars(writer!.tekst),
    szacowany_czas_s: estSeconds(countChars(writer!.tekst)),
    kat_narracji: angle.name,
    kat_id: angle.id,
    ocena_produktu: writer!.ocena_produktu,
    glos: resolveChoice(catalog, writer!.glos ?? lastGlos),
    walidacja: { poprawki: rewrites, uwagi: last.issues },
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
      await invalidateAfterScript(product.id, n);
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
  await diversifyVoices(product, todo);
  // A fatal agent problem (no login, missing binary) affects all agents: surface it once.
  const fatal = results.find((r) => r.status === 'rejected' && r.reason instanceof PipelineError && r.reason.code === ErrorCode.AGENT_SPAWN);
  if (fatal && fatal.status === 'rejected') throw fatal.reason;
  return nums.filter((n) => state.video(product.id, n).script.status === 'done');
}

const VIRAL_SCHEMA = {
  type: 'object', required: ['oceny'],
  properties: {
    oceny: { type: 'array', items: { type: 'object', required: ['numer', 'ocena'], properties: { numer: { type: 'number' }, ocena: { type: 'number' }, mocne_strony: { type: 'array', items: { type: 'string' } }, slabe_strony: { type: 'array', items: { type: 'string' } }, nowy_hook: { type: 'string' }, nowy_tekst: { type: 'string' } } } },
    najlepszy: { type: 'number' },
  },
};

/**
 * Redaktor viralowy: one agent sees all scripts of the product at once, scores each 1–10
 * and rewrites those below minScore. A rewrite only replaces the original after it passes
 * the same static checks + validator as the writer's version; otherwise the original stays.
 * Scripts that already carry a `viral` review are not rewritten again (resume-safe).
 */
export async function runViralEditor(product: Product, nums: number[]): Promise<void> {
  const cfg = loadConfig();
  const vc = cfg.scripts.viral;
  if (vc?.enabled === false || !nums.length) return;
  const minScore = vc?.minScore ?? 7;
  // Context = every finished script of this product (also ones outside this run), so a single
  // redone script is still compared against its siblings; only the ones in `nums` may be rewritten.
  const dir = path.dirname(scriptPath(product.id, 1));
  const all = new Set(nums);
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const m = f.match(/^script_(\d+)\.json$/);
    if (m) all.add(Number(m[1]));
  }
  const scripts = [...all].sort((a, b) => a - b).filter((n) => fs.existsSync(scriptPath(product.id, n))).map((n) => readScript(product.id, n));
  const pending = scripts.filter((s) => nums.includes(s.numer) && !s.viral);
  if (!pending.length) {
    log.info('Redaktor viralowy: wszystkie skrypty już ocenione — pomijam (wznowienie).');
    return;
  }

  const list = scripts
    .map((s) => `--- SKRYPT ${s.numer} · kąt: ${s.kat_narracji}${s.glos ? ` · lektor: ${s.glos.name} (${s.glos.gender}) — przy przepisywaniu zachowaj formy 1. osoby zgodne z tą płcią` : ''}${pending.includes(s) ? '' : ' (już oceniony, nie przepisuj)'} ---\n${s.tekst}`)
    .join('\n\n');
  emit('viral.start', { product: product.id, videos: pending.map((s) => s.numer) });
  log.info(`Redaktor viralowy ocenia ${scripts.length} skryptów (przepisuje oceny < ${minScore})`);

  let out: ViralOut;
  try {
    const r = await runAgent<ViralOut>({
      role: 'viral',
      meta: { product: product.id, video: 0 },
      name: `viral-${product.id}`,
      systemPrompt: loadPrompt('script-viral.system.md', { minScore, ...lengthLimits(), minWords: lengthLimits().minChars, maxWords: lengthLimits().maxChars }) + lengthInstruction() + ctaScriptInstruction(),
      prompt: loadPrompt('script-viral.user.md', { product: productBrief(product), scripts: list, minScore }),
      schema: VIRAL_SCHEMA,
    });
    out = r.data;
    if (!Array.isArray(out?.oceny)) throw new PipelineError(ErrorCode.AGENT_OUTPUT, 'Redaktor viralowy: brak listy „oceny”');
  } catch (e) {
    // The editor is an improvement step: if it fails, the validated scripts stay as they are.
    if (e instanceof PipelineError && e.code === ErrorCode.AGENT_SPAWN) throw e;
    const info = errInfo(e);
    log.warn(`Redaktor viralowy nie zadziałał (${info.code} ${info.message}) — zostawiam skrypty autora.`);
    emit('viral.error', { product: product.id, error: info.message });
    return;
  }

  await Promise.all(
    pending.map(async (s) => {
      const o = out.oceny.find((x) => Number(x.numer) === s.numer);
      const ocena = Math.max(1, Math.min(10, Math.round(Number(o?.ocena) || minScore)));
      const base = { ocena, mocne_strony: o?.mocne_strony, slabe_strony: o?.slabe_strony };
      const newText = o?.nowy_tekst?.trim();
      let result: ScriptFile = { ...s, viral: { ...base, przepisany: false } };

      if (ocena < minScore && newText && newText !== s.tekst) {
        const check = await validateText(product, s.numer, newText, 9).catch((e) => ({ issues: [`Walidacja nie zadziałała: ${errInfo(e).message}`], hard: [`Walidacja nie zadziałała: ${errInfo(e).message}`] }));
        const issues = check.issues;
        // A rewrite must pass the hard checks and not collect more validator notes than the original.
        if (!blocking(check).length && issues.length <= (s.walidacja?.uwagi?.length ?? 0)) {
          const words = countWords(newText);
          const hook = o?.nowy_hook?.trim() || newText.split(/(?<=[.!?])\s+/).slice(0, 1).join(' ');
          result = {
            ...s, hook, tekst: newText, liczba_slow: words, liczba_znakow: countChars(newText), szacowany_czas_s: estSeconds(countChars(newText)),
            viral: { ...base, przepisany: true, oryginal: { hook: s.hook, tekst: s.tekst, liczba_slow: s.liczba_slow, szacowany_czas_s: s.szacowany_czas_s } },
          };
          log.ok(`Redaktor viralowy przepisał skrypt ${s.numer} (ocena ${ocena}/10, ${countChars(newText)} znaków)`);
        } else {
          result = { ...s, viral: { ...base, przepisany: false, odrzucona_wersja: { tekst: newText, problemy: issues } } };
          log.warn(`Skrypt ${s.numer}: wersja redaktora viralowego odrzucona przez walidację — zostaje oryginał. ${issues.join(' | ')}`);
        }
      } else log.info(`Skrypt ${s.numer}: ocena viralowa ${ocena}/10${ocena < minScore ? ' (brak nowej wersji, zostaje oryginał)' : ''}`);

      writeJsonAtomic(scriptPath(product.id, s.numer), result);
      if (result.viral?.przepisany) await invalidateAfterScript(product.id, s.numer);
      emit('viral.review', { product: product.id, video: s.numer, score: ocena, rewritten: !!result.viral?.przepisany, rejected: !!result.viral?.odrzucona_wersja, best: out.najlepszy === s.numer, words: result.liczba_slow, chars: result.liczba_znakow ?? countChars(result.tekst) });
    }),
  );
  emit('viral.done', { product: product.id, best: out.najlepszy });
}

/**
 * A new or changed script makes the old voice-over, timeline, video and captions stale: move them
 * to output/<p>/_archiwum/ and reset the later steps, so they are produced again for the new text.
 */
export async function invalidateAfterScript(productId: string, n: number) {
  const files = [
    paths.out(productId, 'audio', `voice_${n}.mp3`),
    paths.out(productId, 'audio', `voice_${n}.json`),
    paths.out(productId, 'timeline', `timeline_${n}.json`),
    paths.out(productId, 'video', `video_${n}.mp4`),
    paths.out(productId, 'captions', `captions_${n}.json`),
  ].filter((f) => fs.existsSync(f));
  if (files.length) {
    const dir = paths.out(productId, '_archiwum', new Date().toISOString().replace(/[:.]/g, '-'));
    fs.mkdirSync(dir, { recursive: true });
    for (const f of files) fs.renameSync(f, path.join(dir, path.basename(f)));
    log.info(`Film ${n}: nowy skrypt — stary głos/film przeniesione do ${dir}`);
  }
  const v = state.video(productId, n);
  if (files.length || v.voice.status !== 'pending' || v.video.status !== 'pending') await state.resetFrom(productId, n, 'voice');
}

/**
 * Films of one product should not all sound the same: when a writer picked a voice another film
 * already uses, switch to an unused voice of the same gender (grammar in the text stays correct).
 */
export async function diversifyVoices(product: Product, written: number[]) {
  const catalog = await voiceCatalog();
  if (!catalog) return;
  const dir = path.dirname(scriptPath(product.id, 1));
  const all = fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => Number(f.match(/^script_(\d+)\.json$/)?.[1])).filter((n) => n > 0).sort((a, b) => a - b) : [];
  const used = new Set<string>();
  for (const n of all.filter((x) => !written.includes(x))) {
    const g = readScript(product.id, n).glos;
    if (g) used.add(g.id);
  }
  for (const n of all.filter((x) => written.includes(x))) {
    const s = readScript(product.id, n);
    if (!s.glos) continue;
    if (used.has(s.glos.id)) {
      const alt = catalog.voices.find((v) => !used.has(v.id) && v.gender === s.glos!.gender);
      if (alt) {
        log.info(`Film ${n}: głos ${s.glos.name} ma już inny film — biorę ${alt.name} (${alt.gender}), żeby filmy się różniły`);
        s.glos = { ...s.glos, id: alt.id, name: alt.name, powod: `${s.glos.powod ?? ''} (zamiana na ${alt.name}: inny film używa ${s.glos.name})`.trim() };
        writeJsonAtomic(scriptPath(product.id, n), s);
      }
    }
    used.add(s.glos.id);
  }
}

export const readScript = (p: string, n: number) => readJson<ScriptFile>(scriptPath(p, n));
