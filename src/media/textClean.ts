import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig } from '../core/config.js';
import { paths } from '../core/paths.js';
import { logger } from '../core/logger.js';
import { emit } from '../core/events.js';
import { run, ffmpegPath } from '../core/media.js';
import { readJson, writeJsonAtomic } from '../core/fsutil.js';
import type { MediaFile, Product } from '../core/product.js';
import { geminiKey, geminiVision } from '../agents/gemini-api.js';

const log = logger('napisy');

/**
 * Burned-in text removal for product media.
 * 1) Gemini looks at frames every ~0.5 s and marks OVERLAID text (subtitles, captions, watermarks,
 *    usernames, stickers) — not text that physically belongs to the product/packaging.
 * 2) python/remove_text.py removes it by inpainting (LaMa on GPU when installed, else OpenCV Telea).
 * 3) Gemini checks the result; leftovers get a second, wider pass.
 * The clean file is saved next to the originals in media/_bez-napisow/ and reused by later runs.
 */
export const CLEAN_DIR = '_bez-napisow';
const INDEX = 'index.json';

interface Region { t0: number; t1: number; box: [number, number, number, number] }
interface IndexEntry {
  sig: string;
  status: 'clean' | 'cleaned' | 'failed' | 'skipped';
  out?: string;
  regions?: number;
  residual?: number;
  backend?: string;
  error?: string;
  checkedAt: string;
}

const sig = (abs: string) => {
  const st = fs.statSync(abs);
  return `${st.size}-${Math.round(st.mtimeMs)}`;
};

const DETECT_PROMPT = `Na obrazach są kolejne klatki jednego klipu (numer klatki = kolejność, od 0).
Zaznacz WYŁĄCZNIE tekst NAŁOŻONY na obraz w montażu: napisy/podpisy, napisy z TikToka/Reels, znaki wodne, nazwy użytkowników (@...), logo aplikacji, naklejki z tekstem, emoji, ceny i hasła dodane w edytorze.
NIE zaznaczaj tekstu, który fizycznie jest na przedmiotach w scenie (etykiety, opakowania, nadruki na produkcie, ekrany urządzeń).
Dla każdej klatki podaj prostokąty w skali 0–1000 jako [ymin, xmin, ymax, xmax], obejmujące cały napis z obrysem i cieniem.
Odpowiedz tylko JSON-em: {"frames":[{"i":0,"boxes":[[ymin,xmin,ymax,xmax]]}]} — klatka bez nałożonego tekstu ma "boxes": [].`;

/** Sample frames → Gemini → regions in time (normalised boxes). */
let localMissing = false;

/** Local OCR detector (EasyOCR on the GPU): no API, no daily limits. null = not installed. */
async function detectLocal(abs: string): Promise<Region[] | null> {
  if (localMissing) return null;
  const py = loadConfig().tts.python;
  const r = await run(py, [path.join(paths.root, 'python', 'detect_text.py'), '--in', abs], { timeoutMs: 20 * 60000, env: { PYTHONIOENCODING: 'utf-8' } });
  let j: { ok?: boolean; regions?: Region[]; error?: string; missing?: boolean; gpu?: boolean } = {};
  try {
    j = JSON.parse(r.stdout.trim().split(/\r?\n/).pop() ?? '{}');
  } catch {
    /* below */
  }
  if (j.missing || /No module named '(easyocr|torch)'/.test(r.stderr)) {
    localMissing = true;
    log.warn(`Lokalne wykrywanie napisów niedostępne (${j.error ?? 'brak EasyOCR'}) — zainstaluj: ${py} -m pip install easyocr`);
    return null;
  }
  if (r.code !== 0 || !j.ok) throw new Error(`lokalne wykrywanie napisów: ${j.error ?? r.stderr.trim().split(/\r?\n/).slice(-3).join(' ')}`);
  return (j.regions ?? []).map((x) => ({ t0: x.t0, t1: x.t1, box: x.box }));
}

/** Detector choice (Ustawienia → Wideo): auto = local OCR when installed, else Gemini. */
async function detect(abs: string, kind: MediaFile['kind'], workDir: string): Promise<Region[]> {
  const mode = loadConfig().video.textDetector ?? 'auto';
  if (mode !== 'gemini') {
    const local = await detectLocal(abs);
    if (local) return local;
    if (mode === 'local') throw new Error('wybrano lokalne wykrywanie, a EasyOCR nie jest zainstalowane (python -m pip install easyocr)');
  }
  if (!geminiKey()) throw new Error('brak lokalnego wykrywania (EasyOCR) i brak GEMINI_API_KEY');
  return detectGemini(abs, kind, workDir);
}

async function detectGemini(abs: string, kind: MediaFile['kind'], workDir: string): Promise<Region[]> {
  // Frames are sampled with OpenCV (the ffmpeg bundled with Remotion lacks the fps filter).
  const py = loadConfig().tts.python;
  const ex = await run(py, [path.join(paths.root, 'python', 'extract_frames.py'), '--in', abs, '--out-dir', workDir, '--step', '0.5', '--max', '60'], { timeoutMs: 300000, env: { PYTHONIOENCODING: 'utf-8' } });
  let parsed: { ok?: boolean; frames?: Array<{ t: number; file: string }>; step?: number; error?: string } = {};
  try {
    parsed = JSON.parse(ex.stdout.trim().split(/\r?\n/).pop() ?? '{}');
  } catch {
    /* handled below */
  }
  if (/No module named 'cv2'/.test(ex.stderr)) throw new Error(`brak OpenCV w Pythonie — zainstaluj: ${py} -m pip install -r python/requirements-media.txt`);
  if (ex.code !== 0 || !parsed.ok || !parsed.frames?.length) throw new Error(`nie udało się pobrać klatek: ${parsed.error ?? ex.stderr.slice(-200)}`);
  const frames = parsed.frames;
  const step = kind === 'video' ? parsed.step ?? 0.5 : 0.5;

  const regions: Region[] = [];
  for (let s = 0; s < frames.length; s += 8) {
    const batch = frames.slice(s, s + 8);
    const txt = await geminiVision({ model: loadConfig().video.textDetectModel || 'gemini-3.5-flash', prompt: DETECT_PROMPT, json: true, images: batch.map((f) => ({ mimeType: 'image/jpeg', data: fs.readFileSync(f.file) })) });
    let j: { frames?: Array<{ i: number; boxes?: number[][] }> } = {};
    try {
      j = JSON.parse(txt);
    } catch {
      const m = txt.match(/\{[\s\S]*\}/);
      j = m ? JSON.parse(m[0]) : {};
    }
    for (const fr of j.frames ?? []) {
      const f = batch[Number(fr.i)];
      if (!f) continue;
      for (const b of fr.boxes ?? []) {
        if (!Array.isArray(b) || b.length !== 4) continue;
        const [ymin, xmin, ymax, xmax] = b.map((v) => Math.min(1000, Math.max(0, Number(v))) / 1000);
        if (xmax - xmin < 0.005 || ymax - ymin < 0.005) continue;
        // a sample stands for the time around it (covers text appearing between samples)
        regions.push({ t0: kind === 'video' ? Math.max(0, f.t - step * 0.75) : 0, t1: kind === 'video' ? f.t + step * 0.75 : 1e9, box: [xmin, ymin, xmax, ymax] });
      }
    }
  }
  return regions;
}

async function inpaint(abs: string, regions: Region[], out: string, pad: number, workDir: string): Promise<{ backend: string }> {
  const cfg = loadConfig();
  const regFile = path.join(workDir, `regions-${crypto.randomBytes(3).toString('hex')}.json`);
  fs.writeFileSync(regFile, JSON.stringify({ regions }));
  const r = await run(cfg.tts.python, [path.join(paths.root, 'python', 'remove_text.py'), '--in', abs, '--regions', regFile, '--out', out, '--backend', cfg.video.textRemovalBackend ?? 'auto', '--pad', String(pad)], {
    timeoutMs: 30 * 60000,
    // the Python helper needs the same ffmpeg the pipeline uses (on Windows often only the one bundled with Remotion)
    env: { FFMPEG_PATH: ffmpegPath(), PYTHONIOENCODING: 'utf-8' },
  });
  const last = r.stdout.trim().split(/\r?\n/).pop() ?? '';
  let res: { ok?: boolean; method?: string; device?: string; error?: string } = {};
  try {
    res = JSON.parse(last);
  } catch {
    /* fallthrough */
  }
  if (r.code !== 0 || !res.ok || !fs.existsSync(out)) {
    const why = res.error ?? r.stderr.slice(-300);
    if (/No module named 'cv2'|No module named cv2/.test(r.stderr)) throw new Error(`brak OpenCV w Pythonie — zainstaluj: ${cfg.tts.python} -m pip install -r python/requirements-media.txt`);
    throw new Error(`usuwanie napisów nie powiodło się: ${why}`);
  }
  const method = res.method ?? '?';
  if (method === 'telea') log.warn('Napisy usunięte metodą OpenCV (gorsza jakość na dużych napisach). Zainstaluj PyTorch, żeby używać LaMa: python -m pip install torch');
  return { backend: method === 'lama' ? `lama (${res.device ?? '?'})` : method };
}

/**
 * Make sure every photo/clip of the product is free of overlaid text. Returns the product with
 * cleaned files swapped in (same `file` names, so prompts/media.json stay unchanged).
 */
export async function cleanProductMedia(product: Product): Promise<Product> {
  const cfg = loadConfig();
  if (cfg.video.removeText === false) {
    emit('media.clean', { product: product.id, file: '*', status: 'off', error: 'wyłączone w Ustawieniach' });
    return product;
  }

  const dir = path.join(product.mediaDir, CLEAN_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const indexFile = path.join(dir, INDEX);
  const index = readJson<Record<string, IndexEntry>>(indexFile, {});
  const work = path.join(paths.cache, 'text-clean', product.id);

  const media: MediaFile[] = [];
  const total = product.media.length;
  for (const [idx, m] of product.media.entries()) {
    const pos = `${idx + 1}/${total}`;
    const s = sig(m.abs);
    const prev = index[m.file];
    const cleanOut = path.join(dir, m.kind === 'video' ? `${path.parse(m.file).name}.mp4` : m.file);
    // Reuse earlier results while the original did not change.
    if (prev?.sig === s && prev.status !== 'failed') {
      emit('media.clean', { product: product.id, file: m.file, status: prev.status === 'cleaned' ? 'cleaned' : prev.status, cached: true, backend: prev.backend });
      media.push(prev.status === 'cleaned' && prev.out && fs.existsSync(path.join(dir, prev.out)) ? { ...m, abs: path.join(dir, prev.out) } : m);
      continue;
    }
    if (/\.(svg|gif)$/i.test(m.file)) {
      index[m.file] = { sig: s, status: 'skipped', checkedAt: new Date().toISOString() };
      media.push(m);
      continue;
    }
    const wd = path.join(work, crypto.randomBytes(4).toString('hex'));
    fs.mkdirSync(wd, { recursive: true });
    try {
      emit('media.clean', { product: product.id, file: m.file, status: 'checking', pos });
      const regions = await detect(m.abs, m.kind, wd);
      if (!regions.length) {
        index[m.file] = { sig: s, status: 'clean', regions: 0, checkedAt: new Date().toISOString() };
        log.info(`${m.file}: bez nałożonych napisów`);
        emit('media.clean', { product: product.id, file: m.file, status: 'clean' });
        media.push(m);
        continue;
      }
      log.info(`${m.file}: wykryto nałożony tekst (${regions.length} obszarów) — usuwam`);
      emit('media.clean', { product: product.id, file: m.file, status: 'removing', regions: regions.length, pos });
      const tmpOut = cleanOut.replace(/(\.\w+)$/, '.tmp$1');
      let { backend } = await inpaint(m.abs, regions, tmpOut, 0.012, wd);

      // Verify: anything left? One more, wider pass on the cleaned file.
      const wd2 = path.join(wd, 'check');
      fs.mkdirSync(wd2, { recursive: true });
      let residual = await detect(tmpOut, m.kind, wd2);
      if (residual.length) {
        log.warn(`${m.file}: po pierwszym przebiegu zostało ${residual.length} obszarów — drugi przebieg`);
        const tmp2 = cleanOut.replace(/(\.\w+)$/, '.tmp2$1');
        ({ backend } = await inpaint(tmpOut, residual, tmp2, 0.03, wd));
        fs.renameSync(tmp2, tmpOut);
        const wd3 = path.join(wd, 'check2');
        fs.mkdirSync(wd3, { recursive: true });
        residual = await detect(tmpOut, m.kind, wd3);
      }
      fs.renameSync(tmpOut, cleanOut);
      index[m.file] = { sig: s, status: 'cleaned', out: path.basename(cleanOut), regions: regions.length, residual: residual.length, backend, checkedAt: new Date().toISOString() };
      log.ok(`${m.file}: napisy usunięte (${backend}) → ${path.relative(product.mediaDir, cleanOut)}${residual.length ? ` — UWAGA: kontrola widzi jeszcze ${residual.length} obszar(y)` : ''}`);
      emit('media.clean', { product: product.id, file: m.file, status: 'cleaned', backend, residual: residual.length, out: cleanOut });
      media.push({ ...m, abs: cleanOut });
    } catch (e) {
      const msg = (e as Error).message;
      index[m.file] = { sig: s, status: 'failed', error: msg.slice(0, 300), checkedAt: new Date().toISOString() };
      log.warn(`${m.file}: nie udało się sprawdzić/usunąć napisów (${msg}) — używam oryginału`);
      emit('media.clean', { product: product.id, file: m.file, status: 'failed', error: msg });
      media.push(m);
    } finally {
      writeJsonAtomic(indexFile, index);
      fs.rmSync(wd, { recursive: true, force: true });
    }
  }
  return { ...product, media };
}
