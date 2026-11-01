import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig } from '../core/config.js';
import { initLogFile, logger } from '../core/logger.js';
import { emit } from '../core/events.js';
import { errInfo } from '../core/errors.js';
import { paths } from '../core/paths.js';
import { state } from '../core/state.js';
import { listProducts, loadProduct } from '../core/product.js';
import { agentCommand, loadRunNotes } from '../agents/runner.js';
import { runScriptsStage, runViralEditor, angleFor, scriptPath } from '../stages/scripts.js';
import { runVoiceStage, voicePath, voiceMetaPath } from '../stages/voiceover.js';
import { runVideoStage, videoPath, timelinePath } from '../stages/video.js';
import { runPublishStage, runPublishWorker, enabledPlatforms, captionsFor } from '../stages/publish.js';

const log = logger('start');
const { values } = parseArgs({
  options: {
    product: { type: 'string' },
    count: { type: 'string' },
    /** only these video numbers, e.g. "2" or "1,3" */
    videos: { type: 'string' },
    /** regenerate the selected videos from a stage: script | viral | voice | video | render | captions */
    redo: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    approve: { type: 'boolean', default: false },
    'no-wait': { type: 'boolean', default: false },
    /** override config.publish.autoAfterRender for this run */
    publish: { type: 'boolean' },
    'no-publish': { type: 'boolean', default: false },
    'retry-failed': { type: 'boolean', default: false },
  },
  allowPositionals: true,
});

const logFile = initLogFile('run');
const cfg = loadConfig();
const dryRun = values['dry-run']!;
const products = values.product ? [values.product] : listProducts();
const nums = values.videos
  ? [...new Set(values.videos.split(/[,\s]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0))]
  : Array.from({ length: Math.max(1, Number(values.count ?? cfg.videosPerProduct)) }, (_, i) => i + 1);
const publishOverride = values['no-publish'] ? false : values.publish;
const REDO = ['script', 'viral', 'voice', 'video', 'render', 'captions'] as const;
const redo = values.redo as (typeof REDO)[number] | undefined;
if (redo && !REDO.includes(redo)) {
  log.error(`E_CONFIG --redo musi być jednym z: ${REDO.join(', ')}`);
  process.exit(1);
}

log.info(`Log: ${logFile}`);
log.info(`Produkty: ${products.join(', ') || '(brak)'} | filmy: ${nums.join(', ')}${dryRun ? ' | DRY-RUN' : ''}${values.approve ? ' | z zatwierdzaniem' : ''}${redo ? ` | od nowa od etapu: ${redo}` : ''}${publishOverride === false ? ' | bez publikacji' : ''}`);
if (!products.length) {
  log.error('E_PRODUCT Brak produktów w products/');
  process.exit(1);
}
emit('run.start', { products, videos: nums, dryRun, approve: values.approve, redo: redo ?? null, publish: publishOverride ?? cfg.publish.autoAfterRender ?? true });
loadRunNotes();
await state.recoverInterrupted();
if (values['retry-failed']) await state.resetFailed();
try {
  agentCommand();
} catch (e) {
  log.warn(`${errInfo(e).message} — etapy wymagające agentów nie ruszą.`);
}

/** Move outputs of a regenerated video to output/<p>/_archiwum/<stamp>/ (nothing is deleted). */
function archive(product: string, files: string[]) {
  const dir = paths.out(product, '_archiwum', new Date().toISOString().replace(/[:.]/g, '-'));
  for (const f of files)
    if (fs.existsSync(f)) {
      fs.mkdirSync(dir, { recursive: true });
      fs.renameSync(f, path.join(dir, path.basename(f)));
    }
}

async function applyRedo(product: string) {
  if (!redo) return;
  for (const n of nums) {
    const captions = paths.out(product, 'captions', `captions_${n}.json`);
    const files: Record<string, string[]> = {
      script: [scriptPath(product, n), voicePath(product, n), voiceMetaPath(product, n), timelinePath(product, n), videoPath(product, n), captions],
      viral: [voicePath(product, n), voiceMetaPath(product, n), timelinePath(product, n), videoPath(product, n), captions],
      voice: [voicePath(product, n), voiceMetaPath(product, n), timelinePath(product, n), videoPath(product, n)],
      video: [timelinePath(product, n), videoPath(product, n)],
      render: [videoPath(product, n)],
      captions: [captions],
    };
    if (redo === 'viral') {
      // Back to the writer's validated text, without the review, so the viral editor judges it again.
      const sp = scriptPath(product, n);
      if (!fs.existsSync(sp)) continue;
      const s = JSON.parse(fs.readFileSync(sp, 'utf8'));
      if (s.viral?.oryginal) Object.assign(s, s.viral.oryginal);
      delete s.viral;
      fs.writeFileSync(sp, JSON.stringify(s, null, 2), 'utf8');
    }
    archive(product, files[redo]);
    if (redo !== 'captions') await state.resetFrom(product, n, redo === 'render' ? 'video' : redo === 'viral' ? 'voice' : redo);
    log.info(`Film ${n}: reset od etapu „${redo}” (poprzednie pliki w output/${product}/_archiwum/)`);
  }
}

for (const id of products) {
  log.info(`━━━ PRODUKT: ${id} ━━━`);
  try {
    const product = loadProduct(id);
    await applyRedo(id);
    if (redo === 'captions') {
      for (const n of nums) await captionsFor(product, n);
      emit('stage.done', { stage: 'captions', product: id, ok: nums });
      continue;
    }
    for (const n of nums) state.video(id, n, angleFor(n).id);
    // Tell the panel what is already finished from earlier runs (those steps are skipped silently).
    for (const n of nums) {
      const v = state.video(id, n);
      let words: number | undefined;
      let chars: number | undefined;
      let viral: unknown;
      try {
        const s = JSON.parse(fs.readFileSync(scriptPath(id, n), 'utf8'));
        words = s.liczba_slow;
        chars = s.liczba_znakow;
        viral = s.viral ? { score: s.viral.ocena, rewritten: !!s.viral.przepisany, rejected: !!s.viral.odrzucona_wersja } : undefined;
      } catch {
        /* no script yet */
      }
      emit('video.status', { product: id, video: n, script: v.script.status, voice: v.voice.status, videoStep: v.video.status, words, chars, viral, provider: v.voice.provider, durationMs: v.voice.durationMs, path: v.video.path });
    }
    emit('stage.start', { stage: 'scripts', product: id, videos: nums });
    const scripts = await runScriptsStage(product, nums);
    await runViralEditor(product, scripts);
    emit('stage.done', { stage: 'scripts', product: id, ok: scripts });
    log.info(`Etap 1: ${scripts.length}/${nums.length} skryptów gotowych`);
    emit('stage.start', { stage: 'voice', product: id, videos: scripts });
    const voices = scripts.length ? await runVoiceStage(product, scripts) : [];
    emit('stage.done', { stage: 'voice', product: id, ok: voices });
    log.info(`Etap 2: ${voices.length}/${nums.length} voiceoverów gotowych`);
    emit('stage.start', { stage: 'video', product: id, videos: voices });
    const videos = voices.length ? await runVideoStage(product, voices) : [];
    emit('stage.done', { stage: 'video', product: id, ok: videos });
    log.info(`Etap 3: ${videos.length}/${nums.length} filmów wyrenderowanych i po QA`);
    emit('stage.start', { stage: 'publish', product: id, videos });
    if (videos.length) await runPublishStage(product, videos, { dryRun, approve: values.approve!, wait: !values['no-wait'], publish: publishOverride });
    emit('stage.done', { stage: 'publish', product: id, ok: videos });
  } catch (e) {
    const info = errInfo(e);
    emit('run.error', { product: id, error: info.message, code: info.code });
    log.error(`Produkt ${id} przerwany: ${info.code} ${info.message}`);
  }
}

if (!dryRun && publishOverride !== false) {
  try {
    await runPublishWorker({ wait: cfg.publish.waitForSchedule && !values['no-wait'] });
  } catch (e) {
    log.error(`Kolejka publikacji: ${errInfo(e).message}`);
  }
}

// ── Summary ──
const s = state.get();
const rows: Record<string, string | number>[] = [];
const failures: string[] = [];
for (const id of products) {
  const vids = s.products[id]?.videos ?? {};
  const done = (k: 'script' | 'voice' | 'video') => Object.values(vids).filter((v) => v[k].status === 'done').length;
  const pub = (pl: string) => Object.values(vids).filter((v) => v.publish[pl as 'tiktok']?.status === 'done').length;
  const queued = Object.values(vids).reduce((a, v) => a + Object.values(v.publish).filter((p) => p?.status === 'pending').length, 0);
  rows.push({ produkt: id, skrypty: done('script'), audio: done('voice'), filmy: done('video'), ...Object.fromEntries(enabledPlatforms().map((pl) => [pl, pub(pl)])), 'w kolejce': queued });
  for (const [n, v] of Object.entries(vids)) {
    for (const k of ['script', 'voice', 'video'] as const) if (v[k].status === 'failed') failures.push(`${id} #${n} ${k}: ${v[k].error?.code} ${v[k].error?.message}`);
    for (const [pl, p] of Object.entries(v.publish)) if (p?.status === 'failed') failures.push(`${id} #${n} ${pl}: ${p.error?.code} ${p.error?.message}`);
  }
}
console.log('\n════════════ PODSUMOWANIE ════════════');
console.table(rows);
if (failures.length) {
  console.log('Nie udało się:');
  for (const f of failures) console.log(`  ✗ ${f.slice(0, 400)}`);
} else console.log('Brak błędów.');
console.log(`Pełny log: ${logFile}`);
emit('run.done', { rows, failures });
process.exit(0);
