import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyMultipart from '@fastify/multipart';
import { paths } from '../../core/paths.js';
import { loadConfig, reloadConfig, type PlatformId } from '../../core/config.js';
import { readJson, safeName, writeJsonAtomic, writeFileAtomic } from '../../core/fsutil.js';
import { state } from '../../core/state.js';
import { listProducts, loadProduct } from '../../core/product.js';
import { loadToken } from '../../auth/tokens.js';
import { PROVIDERS, voiceConfigFor } from '../../tts/index.js';
import { enabledPlatforms, enqueueVideos } from '../../stages/publish.js';
import { addClient, listRuns, loadLastRun, readEvents, serverEvent, snapshot } from './bus.js';
import { isBusy, runCollect, startRun, startWorker, status, stopRun } from './processes.js';
import { promptRoutes, ROLE_FILES } from './prompts.js';
import { productRoutes, mediaDirOf } from './products.js';
import { sendFile } from './files.js';
import { insideAllowed, mask, openInExplorer } from './util.js';
import { resolveGemini } from '../../agents/runner.js';
import { readEnvFiles } from '../../core/env.js';
import { listElevenVoices, elevenDiagnose } from '../../tts/providers/elevenlabs-api.js';

const PORT = Number(process.env.GUI_PORT || 4000);
const HOST = '127.0.0.1';
const WEB = path.join(paths.root, 'src', 'gui', 'web');
const DIST = path.join(WEB, 'dist');

// ── build the frontend if missing or older than its sources ──
function newestMtime(dir: string): number {
  let m = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'dist' || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    m = Math.max(m, e.isDirectory() ? newestMtime(p) : fs.statSync(p).mtimeMs);
  }
  return m;
}
const distIndex = path.join(DIST, 'index.html');
if (!fs.existsSync(distIndex) || fs.statSync(distIndex).mtimeMs < newestMtime(WEB)) {
  console.log('Buduję interfejs panelu (vite build)…');
  const { build } = await import('vite');
  await build({ configFile: path.join(WEB, 'vite.config.ts'), logLevel: 'warn' });
}

const app = Fastify({ logger: false, bodyLimit: 10 * 1024 * 1024 });
await app.register(fastifyMultipart, { limits: { fileSize: 2 * 1024 * 1024 * 1024, files: 50 } });
await app.register(fastifyStatic, { root: DIST, prefix: '/', wildcard: true });

// ── local-only hardening: DNS-rebinding guard + CSRF guard for mutating requests ──
app.addHook('onRequest', async (req, reply) => {
  const host = String(req.headers.host ?? '');
  if (!new RegExp(`^(localhost|127\\.0\\.0\\.1|\\[::1\\]):${PORT}$`).test(host)) return reply.code(403).send({ error: 'Panel działa tylko lokalnie' });
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-dropship'] !== '1') return reply.code(403).send({ error: 'Brak nagłówka X-Dropship' });
});
app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
  const code = (err as { statusCode?: number }).statusCode ?? 500;
  reply.code(code).send({ error: err.message });
});

// ── live events ──
app.get('/api/events', (req, reply) => {
  reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  reply.raw.write(`event: snapshot\ndata: ${JSON.stringify({ events: snapshot(), status: status() })}\n\n`);
  addClient(reply.raw);
  const ping = setInterval(() => reply.raw.write(': ping\n\n'), 20000);
  req.raw.on('close', () => clearInterval(ping));
});

// ── run control ──
interface RunBody {
  product?: string;
  count?: number;
  videos?: number[];
  redo?: string;
  dryRun?: boolean;
  approve?: boolean;
  publish?: boolean | null;
  retryFailed?: boolean;
}
function runArgs(b: RunBody): string[] {
  const a: string[] = [];
  if (b.product) a.push('--product', b.product);
  if (b.videos?.length) a.push('--videos', b.videos.join(','));
  else if (b.count) a.push('--count', String(b.count));
  if (b.redo) a.push('--redo', b.redo);
  if (b.dryRun) a.push('--dry-run');
  if (b.approve) a.push('--approve');
  if (b.publish === true) a.push('--publish');
  if (b.publish === false) a.push('--no-publish');
  if (b.retryFailed) a.push('--retry-failed');
  return a;
}
app.get('/api/run/status', async () => status());
app.post<{ Body: RunBody }>('/api/run/start', async (req, reply) => {
  if (req.body.product && !listProducts().includes(req.body.product)) return reply.code(400).send({ error: 'Nieznany produkt' });
  const r = startRun(runArgs(req.body ?? {}));
  return r.ok ? status() : reply.code(409).send({ error: r.error });
});
app.post('/api/run/stop', async (_req, reply) => {
  const r = stopRun();
  return r.ok ? { ok: true } : reply.code(409).send({ error: r.error });
});
app.post<{ Body: { retryFailed?: boolean } }>('/api/run/resume', async (req, reply) => {
  const last = status().lastRunArgs ?? [];
  // Resume continues where the last run stopped: never repeat its --redo (that would start from scratch again).
  const args = last.filter((a, i) => a !== '--retry-failed' && a !== '--redo' && last[i - 1] !== '--redo');
  if (req.body?.retryFailed) args.push('--retry-failed');
  const r = startRun(args);
  return r.ok ? status() : reply.code(409).send({ error: r.error });
});
/** Re-run ONE agent / one video: maps the role to the stage it lives in. */
app.post<{ Body: { product: string; video: number; role: string; dryRun?: boolean } }>('/api/run/agent', async (req, reply) => {
  const redo = { writer: 'script', validator: 'script', viral: 'viral', editor: 'video', captions: 'captions', voice: 'voice', render: 'render' }[req.body.role];
  if (!redo) return reply.code(400).send({ error: 'Nieznana rola' });
  const r = startRun(runArgs({ product: req.body.product, videos: req.body.video > 0 ? [req.body.video] : undefined, redo, dryRun: req.body.dryRun ?? true, publish: false }));
  return r.ok ? status() : reply.code(409).send({ error: r.error });
});

// ── state, videos ──
app.get('/api/state', async () => state.get());

function videoInfo(product: string, n: number) {
  const v = state.get().products[product]?.videos[String(n)];
  const out = (...p: string[]) => paths.out(product, ...p);
  const script = readJson<Record<string, unknown> | null>(out('scripts', `script_${n}.json`), null);
  const voice = readJson<Record<string, unknown> | null>(out('audio', `voice_${n}.json`), null);
  const timeline = readJson<{ source?: string } | null>(out('timeline', `timeline_${n}.json`), null);
  const captions = readJson<Record<string, unknown> | null>(out('captions', `captions_${n}.json`), null);
  const videoFile = out('video', `video_${n}.mp4`);
  const has = fs.existsSync(videoFile);
  return {
    product, n, angle: v?.angle,
    script: script ? { hook: script.hook, tekst: script.tekst, words: script.liczba_slow, seconds: script.szacowany_czas_s, angle: script.kat_narracji, rewrites: (script.walidacja as { poprawki?: number })?.poprawki } : null,
    voice: voice ? { provider: voice.provider, durationMs: voice.durationMs, timestampSource: voice.timestampSource, url: `/files/output/${encodeURIComponent(product)}/audio/voice_${n}.mp3` } : null,
    timelineSource: timeline?.source ?? null,
    video: has ? { path: videoFile, url: `/files/output/${encodeURIComponent(product)}/video/video_${n}.mp4`, size: fs.statSync(videoFile).size, mtime: fs.statSync(videoFile).mtimeMs } : null,
    steps: v ? { script: v.script, voice: v.voice, video: v.video } : null,
    qa: (v?.video as { qa?: unknown } | undefined)?.qa ?? null,
    approval: v?.approval ?? null,
    unpublished: v?.unpublished ?? null,
    publish: v?.publish ?? {},
    captions,
  };
}
app.get('/api/videos', async () => {
  const s = state.get();
  const rows = [];
  for (const product of new Set([...Object.keys(s.products), ...listProducts()])) {
    const nums = new Set(Object.keys(s.products[product]?.videos ?? {}).map(Number));
    const vdir = paths.out(product, 'video');
    if (fs.existsSync(vdir)) for (const f of fs.readdirSync(vdir)) { const m = f.match(/^video_(\d+)\.mp4$/); if (m) nums.add(Number(m[1])); }
    for (const n of [...nums].sort((a, b) => a - b)) rows.push(videoInfo(product, n));
  }
  return rows;
});
app.post<{ Params: { product: string; n: string }; Body: { platforms?: PlatformId[]; confirmed?: boolean; now?: boolean } }>('/api/videos/:product/:n/publish', async (req, reply) => {
  if (!req.body?.confirmed) return reply.code(400).send({ error: 'Publikacja wymaga potwierdzenia' });
  const n = Number(req.params.n);
  const product = loadProduct(req.params.product);
  const platforms = (req.body.platforms ?? enabledPlatforms()).filter((p) => enabledPlatforms().includes(p));
  if (!fs.existsSync(paths.out(product.id, 'video', `video_${n}.mp4`))) return reply.code(404).send({ error: 'Brak pliku filmu' });
  await state.patchVideo(product.id, n, { approval: 'approved' });
  const { plan } = await enqueueVideos(product, [n], platforms, { now: req.body.now });
  // Explicit confirmation in the GUI = these items may go out.
  await state.update(() => {
    const v = state.video(product.id, n);
    for (const pl of platforms) if (v.publish[pl]?.status === 'pending') v.publish[pl]!.confirmedAt = new Date().toISOString();
  });
  if (req.body.now) startWorker();
  serverEvent('gui.queue.changed', {});
  return { plan };
});
app.post<{ Params: { product: string; n: string } }>('/api/videos/:product/:n/reject', async (req) => {
  const n = Number(req.params.n);
  await state.patchVideo(req.params.product, n, { approval: 'rejected', unpublished: { reason: 'odrzucony w panelu', at: new Date().toISOString() } });
  await state.update(() => {
    const v = state.video(req.params.product, n);
    for (const ps of Object.values(v.publish)) if (ps && ps.status === 'pending') ps.status = 'skipped';
  });
  serverEvent('gui.queue.changed', {});
  return videoInfo(req.params.product, n);
});

// ── publish queue ──
app.get('/api/publish', async () => {
  const s = state.get();
  const items = [];
  for (const [product, p] of Object.entries(s.products))
    for (const [n, v] of Object.entries(p.videos))
      for (const [platform, ps] of Object.entries(v.publish)) if (ps) items.push({ product, n: Number(n), platform, ...ps, path: paths.out(product, 'video', `video_${n}.mp4`) });
  items.sort((a, b) => Date.parse(a.scheduledAt ?? '0') - Date.parse(b.scheduledAt ?? '0'));
  const cfg = loadConfig().publish;
  const day = 86_400_000;
  const tokens = Object.fromEntries(
    (['tiktok', 'facebook', 'youtube', 'instagram'] as const).map((pl) => {
      const t = loadToken(pl);
      return [pl, t ? { connected: true, savedAt: t.savedAt, expiresAt: t.expiresAt ?? null, refreshExpiresAt: t.refreshExpiresAt ?? null, extra: { pageName: t.extra?.pageName, igUsername: t.extra?.igUsername, channelTitle: t.extra?.channelTitle } } : { connected: false }];
    }),
  );
  const warnings: Array<{ platform: string; level: 'warn' | 'error' | 'info'; text: string }> = [];
  for (const pl of enabledPlatforms()) if (!tokens[pl].connected) warnings.push({ platform: pl, level: 'error', text: `Brak tokenu — uruchom npm run auth:${pl}` });
  if (cfg.platforms.tiktok.enabled && cfg.platforms.tiktok.mode === 'direct' && cfg.platforms.tiktok.privacyLevel === 'SELF_ONLY')
    warnings.push({ platform: 'tiktok', level: 'warn', text: 'Aplikacja bez audytu TikToka publikuje jako PRYWATNE (SELF_ONLY). Po audycie zmień privacyLevel albo użyj trybu „inbox”.' });
  const tt = loadToken('tiktok');
  if (tt?.refreshExpiresAt) warnings.push({ platform: 'tiktok', level: tt.refreshExpiresAt - Date.now() < 14 * day ? 'warn' : 'info', text: `Token TikTok (refresh) wygasa za ${Math.max(0, Math.round((tt.refreshExpiresAt - Date.now()) / day))} dni.` });
  const yt = loadToken('youtube');
  if (yt) {
    const left = Math.round((Date.parse(yt.savedAt) + 7 * day - Date.now()) / day);
    warnings.push({ platform: 'youtube', level: left < 3 ? 'warn' : 'info', text: `Jeśli aplikacja Google jest w trybie „Testing”, token YouTube wygaśnie za ok. ${Math.max(0, left)} dni (refresh token żyje tam 7 dni). Po publikacji aplikacji (In production) to ograniczenie znika.` });
  }
  if (cfg.platforms.youtube.enabled) warnings.push({ platform: 'youtube', level: 'info', text: 'Projekt API YouTube bez audytu: filmy są blokowane jako prywatne.' });
  const waitingConfirm = items.filter((i) => i.status === 'pending' && i.requiresConfirm && !i.confirmedAt);
  return { items, tokens, warnings, waitingConfirm, spacing: cfg.spacing, autoAfterRender: cfg.autoAfterRender ?? true, busy: isBusy() };
});
app.post<{ Body: { items: Array<{ product: string; n: number; platform: PlatformId }>; startNow?: boolean } }>('/api/publish/confirm', async (req) => {
  await state.update(() => {
    for (const it of req.body.items ?? []) {
      const ps = state.video(it.product, it.n).publish[it.platform];
      if (ps && ps.status === 'pending') ps.confirmedAt = new Date().toISOString();
    }
  });
  if (req.body.startNow) startWorker();
  serverEvent('gui.queue.changed', {});
  return { ok: true };
});
app.post<{ Body: { product: string; n: number; platform: PlatformId } }>('/api/publish/cancel', async (req) => {
  await state.publish(req.body.product, req.body.n, req.body.platform, { status: 'skipped' });
  serverEvent('gui.queue.changed', {});
  return { ok: true };
});
app.post<{ Body: { product: string; n: number; platform: PlatformId } }>('/api/publish/retry', async (req) => {
  await state.publish(req.body.product, req.body.n, req.body.platform, { status: 'pending', error: undefined, scheduledAt: new Date().toISOString(), confirmedAt: new Date().toISOString() });
  startWorker();
  return { ok: true };
});
app.post('/api/publish/worker', async (_req, reply) => {
  const r = startWorker();
  return r.ok ? { ok: true } : reply.code(409).send({ error: r.error });
});

// Background scheduler: publishes due, confirmed items without keeping a terminal open.
let schedulerOn = true;
app.get('/api/publish/scheduler', async () => ({ on: schedulerOn }));
app.put<{ Body: { on: boolean } }>('/api/publish/scheduler', async (req) => ({ on: (schedulerOn = !!req.body.on) }));
setInterval(() => {
  if (!schedulerOn || isBusy().worker || isBusy().run) return;
  const s = state.get();
  const due = Object.values(s.products).some((p) =>
    Object.values(p.videos).some((v) => Object.values(v.publish).some((ps) => ps?.status === 'pending' && (!ps.requiresConfirm || ps.confirmedAt) && Date.parse(ps.scheduledAt ?? '0') <= Date.now())),
  );
  if (due) startWorker();
}, 60_000);

// ── config + env ──
app.get('/api/config', async () => ({ config: readJson(paths.config), defaults: readJson(path.join(paths.root, 'config.default.json'), null) }));
app.put<{ Body: Record<string, unknown> }>('/api/config', async (req, reply) => {
  const c = req.body as { agents?: unknown; scripts?: { angles?: unknown[] }; tts?: { providers?: unknown[] }; video?: unknown; publish?: unknown };
  if (!c?.agents || !c.scripts?.angles?.length || !c.tts?.providers?.length || !c.video || !c.publish) return reply.code(400).send({ error: 'Niekompletna konfiguracja (agents, scripts.angles, tts.providers, video, publish)' });
  writeJsonAtomic(paths.config, c);
  reloadConfig();
  return { ok: true };
});
app.post('/api/config/reset', async () => {
  const d = path.join(paths.root, 'config.default.json');
  writeJsonAtomic(paths.config, readJson(d));
  reloadConfig();
  return { ok: true };
});
const ENV_KEYS = [
  { key: 'TIKTOK_CLIENT_KEY', group: 'TikTok' }, { key: 'TIKTOK_CLIENT_SECRET', group: 'TikTok' }, { key: 'TIKTOK_REDIRECT_URI', group: 'TikTok' },
  { key: 'META_APP_ID', group: 'Facebook / Instagram' }, { key: 'META_APP_SECRET', group: 'Facebook / Instagram' }, { key: 'META_REDIRECT_URI', group: 'Facebook / Instagram' },
  { key: 'GOOGLE_CLIENT_ID', group: 'YouTube' }, { key: 'GOOGLE_CLIENT_SECRET', group: 'YouTube' },
  { key: 'ELEVENLABS_API_KEY', group: 'ElevenLabs (opcjonalnie)', optional: true },
  { key: 'GEMINI_API_KEY', group: 'Gemini API — agenci i głos (opcjonalnie)', optional: true },
  { key: 'KIMI_API_KEY', group: 'Kimi (Moonshot) — agenci (opcjonalnie)', optional: true },
];
app.get('/api/env', async () => {
  const envFile = path.join(paths.root, '.env');
  const parsed = readEnvFiles();
  return {
    exists: fs.existsSync(envFile) || fs.existsSync(path.join(paths.root, '.env.local')),
    keys: ENV_KEYS.map((k) => ({ ...k, set: !!parsed[k.key]?.trim() })),
    elevenlabsTail: mask(parsed.ELEVENLABS_API_KEY),
  };
});
/**
 * Save one key into .env from the panel (whitelisted names only). Creates .env from .env.example
 * when missing, replaces an existing line or appends one, and applies it to the running server
 * at once. The value is never sent back to the browser.
 */
app.put<{ Body: { key: string; value: string } }>('/api/env', async (req, reply) => {
  const key = String(req.body?.key ?? '');
  const value = String(req.body?.value ?? '').trim();
  if (!ENV_KEYS.some((k) => k.key === key)) return reply.code(400).send({ error: 'Nieznany klucz' });
  if (/[\r\n]/.test(value)) return reply.code(400).send({ error: 'Klucz nie może zawierać nowych linii' });
  const envFile = path.join(paths.root, '.env');
  if (!fs.existsSync(envFile)) {
    const example = path.join(paths.root, '.env.example');
    fs.writeFileSync(envFile, fs.existsSync(example) ? fs.readFileSync(example, 'utf8') : '', 'utf8');
  }
  const lines = fs.readFileSync(envFile, 'utf8').split(/\r?\n/);
  const re = new RegExp(`^\\s*#?\\s*${key}\\s*=`);
  const i = lines.findIndex((l) => re.test(l));
  const line = value ? `${key}=${value}` : `# ${key}=`;
  if (i >= 0) lines[i] = line;
  else lines.push(line);
  writeFileAtomic(envFile, lines.join('\n').replace(/\n*$/, '\n'));
  // .env.local (written by some tools) wins over .env on start — keep it in sync so the new key sticks.
  const local = path.join(paths.root, '.env.local');
  if (fs.existsSync(local)) {
    const ll = fs.readFileSync(local, 'utf8').split(/\r?\n/);
    const k = ll.findIndex((l) => re.test(l));
    if (k >= 0) {
      ll[k] = line;
      writeFileAtomic(local, ll.join('\n').replace(/\n*$/, '\n'));
    }
  }
  if (value) process.env[key] = value;
  else delete process.env[key];
  return { ok: true, set: !!value };
});
app.post('/api/fcc/test', async () => runCollect('agents-test', 'src/cli/agents-test.ts'));
/** Is plain Claude Code signed in with the user's Claude account? (no tokens are returned) */
app.get('/api/engines', async () => {
  const env = { ...process.env };
  for (const k of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY']) delete env[k];
  const r = spawnSync('claude', ['auth', 'status'], { encoding: 'utf8', env, shell: process.platform === 'win32', timeout: 20000 });
  const gemini = { installed: !!resolveGemini(), loggedIn: fs.existsSync(path.join(os.homedir(), '.gemini', 'oauth_creds.json')), apiKey: !!(process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim()) };
  if (r.error || r.status === null) return { claude: { installed: false, loggedIn: false }, gemini };
  try {
    const j = JSON.parse(r.stdout);
    return { claude: { installed: true, loggedIn: !!j.loggedIn, authMethod: j.authMethod, email: j.email ?? null, subscription: j.subscriptionType ?? null }, gemini };
  } catch {
    return { claude: { installed: true, loggedIn: /logged in/i.test(r.stdout) && !/not logged/i.test(r.stdout) }, gemini };
  }
});

/** Live check of the API keys: does each one actually work, and if not — why. */
app.get('/api/keys/check', async () => {
  const eleven = await elevenDiagnose();
  let gemini: { keyPresent: boolean; ok: boolean; message: string };
  const gk = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  if (!gk) gemini = { keyPresent: false, ok: false, message: 'Brak GEMINI_API_KEY (Ustawienia → Klucze w .env)' };
  else {
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=5', { headers: { 'x-goog-api-key': gk } });
      const t = await r.text();
      gemini = r.ok ? { keyPresent: true, ok: true, message: `Klucz działa (…${gk.slice(-4)}).` } : { keyPresent: true, ok: false, message: `Google odrzuca klucz (HTTP ${r.status}): ${t.slice(0, 160)}` };
    } catch (e) {
      gemini = { keyPresent: true, ok: false, message: `Brak połączenia z Google: ${(e as Error).message}` };
    }
  }
  let kimi: { keyPresent: boolean; ok: boolean; message: string };
  const kk = process.env.KIMI_API_KEY?.trim() || process.env.MOONSHOT_API_KEY?.trim();
  if (!kk) kimi = { keyPresent: false, ok: false, message: 'Brak KIMI_API_KEY (Ustawienia → Klucze w .env)' };
  else {
    try {
      const base = (process.env.KIMI_BASE_URL?.trim() || 'https://api.moonshot.ai/v1').replace(/\/+$/, '');
      const r = await fetch(`${base}/models`, { headers: { Authorization: `Bearer ${kk}` } });
      const t = await r.text();
      const ids = r.ok ? ((JSON.parse(t).data ?? []) as Array<{ id: string }>).map((x) => x.id) : [];
      kimi = r.ok ? { keyPresent: true, ok: true, message: `Klucz działa (…${kk.slice(-4)}). Modele: ${ids.filter((x) => /k3|k2|kimi/i.test(x)).slice(0, 8).join(', ') || ids.slice(0, 5).join(', ')}` } : { keyPresent: true, ok: false, message: `Moonshot odrzuca klucz (HTTP ${r.status}): ${t.slice(0, 160)}` };
    } catch (e) {
      kimi = { keyPresent: true, ok: false, message: `Brak połączenia z Moonshot: ${(e as Error).message}` };
    }
  }
  const local = fs.existsSync(path.join(paths.root, '.env.local'));
  return { kimi, eleven: { ...eleven, ok: eleven.keyPresent && eleven.keyValid }, gemini, files: { env: fs.existsSync(path.join(paths.root, '.env')), envLocal: local } };
});

/** Voices of the user's ElevenLabs account (needs ELEVENLABS_API_KEY). */
app.get('/api/tts/elevenlabs/voices', async (_req, reply) => {
  if (!process.env.ELEVENLABS_API_KEY?.trim()) return { hasKey: false, voices: [] };
  try {
    const v = await listElevenVoices();
    return { hasKey: true, voices: v.map((x) => ({ id: x.voice_id, name: x.name, category: x.category, labels: x.labels ?? {} })) };
  } catch (e) {
    return reply.code(502).send({ error: (e as Error).message });
  }
});

// ── TTS ──
app.get('/api/tts', async () => {
  const cfg = loadConfig().tts;
  const ids = [...new Set([...cfg.providers, ...Object.keys(PROVIDERS)])];
  const providers = await Promise.all(
    ids.map(async (id) => {
      const chk = await PROVIDERS[id].check(voiceConfigFor(id)).catch((e: Error) => ({ available: false, reason: e.message }));
      return { id, inOrder: cfg.providers.indexOf(id), ...chk };
    }),
  );
  const usage = readJson<Record<string, unknown>>(path.join(paths.logs, 'tts-usage.json'), {});
  const parsed = readEnvFiles();
  const audio: Array<{ product: string; file: string; url: string; meta: unknown }> = [];
  if (fs.existsSync(paths.output))
    for (const product of fs.readdirSync(paths.output)) {
      const dir = paths.out(product, 'audio');
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir).filter((f) => /^voice_\d+\.mp3$/.test(f)))
        audio.push({ product, file: f, url: `/files/output/${encodeURIComponent(product)}/audio/${f}`, meta: readJson(path.join(dir, f.replace('.mp3', '.json')), null) });
    }
  return { providers, usage, keys: { 'elevenlabs-api': mask(parsed.ELEVENLABS_API_KEY) }, audio, voice: cfg.voice };
});
app.post('/api/tts/test', async () => runCollect('tts-test', 'src/cli/tts-test.ts'));

// ── agents: history and transcripts ──
app.get<{ Querystring: { product: string; video: string; role: string } }>('/api/agents/history', async (req) => {
  const dir = path.join(paths.logs, 'agents');
  if (!fs.existsSync(dir)) return [];
  const prefix = safeName(`${req.query.product}#${req.query.video}:${req.query.role}`) + '-';
  const out = [];
  for (const run of fs.readdirSync(dir).sort().reverse())
    for (const f of fs.readdirSync(path.join(dir, run)).filter((f) => f.startsWith(prefix) && f.endsWith('.jsonl'))) {
      const evs = readEvents(path.join(dir, run, f));
      const start = evs.find((e) => e.type === 'agent.start');
      const end = evs.find((e) => e.type === 'agent.done' || e.type === 'agent.error');
      out.push({ run, file: f, attempt: start?.attempt ?? 0, startedAt: start?.t, tier: start?.tier, end: end ? { type: end.type, durationMs: end.durationMs, model: end.model, usage: end.usage, error: end.error, result: end.result, reasoning: end.reasoning } : null });
    }
  return out;
});
app.get<{ Querystring: { run: string; file: string } }>('/api/agents/transcript', async (req) => readEvents(path.join(paths.logs, 'agents', path.basename(req.query.run), path.basename(req.query.file))));
app.get('/api/roles', async () => Object.fromEntries(Object.entries(ROLE_FILES).map(([k, v]) => [k, v.label])));

// ── logs ──
app.get('/api/logs/runs', async () => listRuns());
app.get<{ Params: { id: string } }>('/api/logs/runs/:id', async (req) => readEvents(path.join(paths.logs, 'events', `${path.basename(req.params.id)}.jsonl`)).filter((e) => !['agent.delta', 'agent.thinking', 'render.progress'].includes(e.type)));

// ── files + OS helpers ──
app.get<{ Params: { '*': string } }>('/files/output/*', async (req, reply) => {
  const abs = insideAllowed(path.join(paths.output, decodeURIComponent(req.params['*'])), [paths.output]);
  return abs ? sendFile(req, reply, abs) : reply.code(403).send({ error: 'Poza folderem output' });
});
/** Open an output/product file in the browser by its absolute path (only inside the project folders). */
app.get<{ Querystring: { p?: string } }>('/files/by-path', async (req, reply) => {
  const abs = insideAllowed(String(req.query.p ?? ''));
  return abs && fs.existsSync(abs) && fs.statSync(abs).isFile() ? sendFile(req, reply, abs) : reply.code(404).send({ error: 'Nie ma takiego pliku' });
});
app.get<{ Params: { id: string; file: string } }>('/files/media/:id/:file', async (req, reply) => {
  const dir = mediaDirOf(req.params.id);
  return sendFile(req, reply, path.join(dir, path.basename(req.params.file)));
});
app.post<{ Body: { path: string } }>('/api/open', async (req, reply) => {
  const err = openInExplorer(String(req.body?.path ?? ''));
  return err ? reply.code(404).send({ error: err }) : { ok: true };
});

promptRoutes(app);
productRoutes(app);

// SPA fallback
app.setNotFoundHandler((req, reply) => {
  if (req.url.startsWith('/api/') || req.url.startsWith('/files/')) return reply.code(404).send({ error: 'Nie znaleziono' });
  return reply.sendFile('index.html');
});

const last = loadLastRun();
await app.listen({ port: PORT, host: HOST });
console.log(`\n  Panel Dropship działa: http://localhost:${PORT}  (tylko lokalnie)${last ? `\n  Wczytano ostatni przebieg: ${last}` : ''}\n`);
