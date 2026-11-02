import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../core/config.js';
import { paths } from '../core/paths.js';
import { state } from '../core/state.js';
import { logger } from '../core/logger.js';
import { emit } from '../core/events.js';
import { errInfo } from '../core/errors.js';
import { readJson, writeJsonAtomic, tmpPathFor, moveNoOverwrite } from '../core/fsutil.js';
import { pool } from '../core/retry.js';
import { probe, run, ffmpegPath } from '../core/media.js';
import { productBrief, type MediaFile, type Product } from '../core/product.js';
import { runAgent, loadPrompt } from '../agents/runner.js';
import { prepareBundle, renderVideo, qaVideo, assertQa, listMusic, detectFreezes } from '../render/render.js';
import { CAPTION_STYLES, MOTIONS, TRANSITIONS, type Motion, type Segment, type Transition, type TimelineProps, type VideoProps, type Word } from '../shared/types.js';
import { PRESETS, presetFor, type StylePreset } from '../shared/presets.js';
import type { VoiceMeta } from '../tts/types.js';
import { readScript, angleFor } from './scripts.js';
import { ctaHeadline, ctaFactText } from '../core/cta.js';
import { cleanProductMedia } from '../media/textClean.js';
import { voiceMetaPath, voicePath } from './voiceover.js';

const log = logger('etap3:wideo');

export const videoPath = (p: string, n: number) => paths.out(p, 'video', `video_${n}.mp4`);
export const timelinePath = (p: string, n: number) => paths.out(p, 'timeline', `timeline_${n}.json`);

interface AgentTimeline {
  preset?: string;
  segments?: Array<{ startMs: number; endMs: number; media: string; motion?: string; transition?: string; fit?: string }>;
  captionStyle?: string;
  accentColor?: string;
  emphasisWords?: string[];
  hookTitle?: string;
  music?: string;
  reason?: string;
  voiceSpeed?: number;
  cta?: { headline?: string; sub?: string; startMs?: number };
}

/** What the editor decided, saved next to the props in timeline_N.json (and shown in the panel). */
export interface MontagePlan {
  preset: string;
  presetLabel: string;
  music?: string;
  /** voice-over tempo chosen by the editor (1 = original) */
  voiceSpeed?: number;
  reason?: string;
  emphasisWords: string[];
  shots: Array<{ plik: string; od_ms: number; do_ms: number; ruch: Motion; przejscie: Transition }>;
}

export function sentences(words: Word[]) {
  const out: Array<{ text: string; startMs: number; endMs: number }> = [];
  let cur: Word[] = [];
  for (const w of words) {
    cur.push(w);
    if (/[.!?…]$/.test(w.word)) {
      out.push({ text: cur.map((x) => x.word).join(' '), startMs: cur[0].startMs, endMs: w.endMs });
      cur = [];
    }
  }
  if (cur.length) out.push({ text: cur.map((x) => x.word).join(' '), startMs: cur[0].startMs, endMs: cur[cur.length - 1].endMs });
  return out;
}

const pickEnum = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const normWord = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Only numbers that exist in the product data or the script may appear on screen. */
export function onlyKnownNumbers(text: string, source: string): boolean {
  const src = source.replace(/\s/g, '');
  return (text.match(/\d+(?:[.,]\d+)?/g) ?? []).every((n) => src.includes(n));
}

/**
 * Turn whatever the agent returned into a valid, gap-free timeline within its style preset:
 * known media only (media folder / media.json), first shot at 0 s, contiguous coverage of [0, total],
 * cuts snapped to word starts, shot length inside the preset rhythm (never above 3 s),
 * motion on every shot, no identical shots back to back, "contain" only for landscape material.
 */
export function normalizeTimeline(raw: AgentTimeline, media: MediaFile[], words: Word[], totalMs: number, preset: StylePreset = PRESETS[0], landscape: Set<string> = new Set()) {
  const byName = new Map(media.map((m) => [m.file.toLowerCase(), m]));
  const starts = words.map((w) => w.startMs);
  const snap = (ms: number) => {
    let best = ms;
    let d = 260;
    for (const s of starts) if (Math.abs(s - ms) < d) (d = Math.abs(s - ms)), (best = s);
    return best;
  };
  const maxShot = Math.min(3000, preset.cutMaxMs);
  const minShot = Math.max(500, Math.round(preset.cutMinMs * 0.7));
  const motionAt = (i: number) => preset.motions[i % preset.motions.length];

  let segs = (raw.segments ?? [])
    .map((s) => ({ ...s, m: byName.get(String(s.media ?? '').toLowerCase()) ?? byName.get(path.basename(String(s.media ?? '')).toLowerCase()) }))
    .filter((s) => s.m && Number.isFinite(s.startMs) && Number.isFinite(s.endMs))
    .sort((a, b) => a.startMs - b.startMs)
    .map((s, i) => ({
      startMs: i === 0 ? 0 : snap(Math.max(0, Math.min(totalMs, s.startMs))),
      m: s.m!,
      // every shot moves: "static" is never accepted
      motion: s.motion !== 'static' && (MOTIONS as string[]).includes(String(s.motion)) ? (s.motion as Motion) : motionAt(i),
      // the opening has no transition: the strongest shot is there from frame 0
      transition: i === 0 ? ('cut' as Transition) : pickEnum(s.transition, TRANSITIONS, preset.transitions[i % preset.transitions.length]),
      fit: s.fit === 'contain' && landscape.has(s.m!.file) ? ('contain' as const) : ('cover' as const),
    }));
  if (!segs.length) return null;

  // Drop shots shorter than the preset allows (merge into the previous one).
  segs = segs.filter((s, i) => i === 0 || s.startMs - segs[i - 1].startMs >= minShot);
  const out: Segment[] = [];
  segs.forEach((s, i) => {
    const end = i + 1 < segs.length ? segs[i + 1].startMs : totalMs;
    // Split shots longer than the preset rhythm, each part with a different movement.
    const parts = Math.max(1, Math.ceil((end - s.startMs) / maxShot));
    for (let k = 0; k < parts; k++) {
      const a = k === 0 ? s.startMs : snap(s.startMs + ((end - s.startMs) * k) / parts);
      const b = k === parts - 1 ? end : snap(s.startMs + ((end - s.startMs) * (k + 1)) / parts);
      if (b - a < 300) continue;
      out.push({
        startMs: a, endMs: b, src: `media/${s.m.file}`, kind: s.m.kind,
        motion: k === 0 ? s.motion : motionAt(preset.motions.indexOf(s.motion) + k),
        transition: k === 0 ? s.transition : 'cut', fit: s.fit,
      });
    }
  });
  if (out.length) out[0] = { ...out[0], startMs: 0 };
  // Never the same file twice in a row.
  for (let i = 1; i < out.length; i++)
    if (out[i].src === out[i - 1].src && media.length > 1) {
      const alt = media.find((m) => `media/${m.file}` !== out[i - 1].src && `media/${m.file}` !== out[i + 1]?.src) ?? media[0];
      out[i] = { ...out[i], src: `media/${alt.file}`, kind: alt.kind };
    }
  return out;
}

/** Deterministic montage used when the editing agent fails: preset rhythm, cuts on word starts. */
export function fallbackTimeline(media: MediaFile[], words: Word[], totalMs: number, preset: StylePreset = PRESETS[0]): Segment[] {
  const step = Math.round((preset.cutMinMs + Math.min(3000, preset.cutMaxMs)) / 2);
  const cuts = [0];
  for (const w of words) if (w.startMs - cuts[cuts.length - 1] >= step && totalMs - w.startMs > 900) cuts.push(w.startMs);
  return cuts.map((s, i) => {
    const m = media[i % media.length];
    return {
      startMs: s, endMs: cuts[i + 1] ?? totalMs, src: `media/${m.file}`, kind: m.kind,
      motion: preset.motions[i % preset.motions.length], transition: i === 0 ? 'cut' : preset.transitions[i % preset.transitions.length], fit: 'cover',
    };
  });
}

/** Deterministic montage checks (also re-run after render): first shot at 0 s, no gaps, no shot > 4 s without movement. */
export function qaTimeline(segments: Segment[], totalMs: number): string[] {
  const p: string[] = [];
  if (!segments.length) return ['montaż nie ma ujęć'];
  if (segments[0].startMs !== 0) p.push(`pierwsze ujęcie zaczyna się w ${segments[0].startMs} ms, a nie w 0 s`);
  segments.forEach((s, i) => {
    if (i > 0 && s.startMs !== segments[i - 1].endMs) p.push(`dziura/nakładanie między ujęciem ${i} a ${i + 1}`);
    if (s.endMs - s.startMs > 4000 && s.motion === 'static') p.push(`ujęcie ${i + 1} trwa ${((s.endMs - s.startMs) / 1000).toFixed(1)} s bez ruchu`);
  });
  if (Math.abs(segments[segments.length - 1].endMs - totalMs) > 50) p.push('montaż nie pokrywa całego nagrania lektora');
  return p;
}

async function designTimeline(product: Product, n: number, voice: VoiceMeta, musicTracks: string[]): Promise<{ props: TimelineProps; source: 'agent' | 'fallback'; plan: MontagePlan; music?: string; speed: number }> {
  const cfg = loadConfig();
  const script = readScript(product.id, n);
  const preset = presetFor(n);
  const sents = sentences(voice.words);
  const total = voice.durationMs;
  const clipMs = new Map<string, number>();
  const landscape = new Set<string>();
  const mediaList = await Promise.all(
    product.media.map(async (m) => {
      const desc = m.description ? ` — ${m.description}` : ' — (brak opisu w media.json: nie zgaduj zawartości, używaj tylko jako ujęcia ogólnego)';
      const pr = await probe(m.abs).catch(() => null);
      const w = pr?.video?.width ?? 0;
      const h = pr?.video?.height ?? 0;
      const orient = w && h ? (w > h * 1.15 ? 'poziome' : h > w * 1.15 ? 'pionowe' : 'kwadratowe') : 'nieznana orientacja';
      if (orient === 'poziome') landscape.add(m.file);
      if (m.kind !== 'video') return `- ${m.file} (zdjęcie, ${orient})${desc}`;
      const d = pr?.durationMs ?? 0;
      if (d) clipMs.set(`media/${m.file}`, d);
      return `- ${m.file} (wideo, ${(d / 1000).toFixed(1)} s, ${orient})${desc}`;
    }),
  );
  const endMs = total + cfg.video.tailMs;
  // CTA end screen: readable, about 2 s at the very end.
  const ctaDefault = Math.max(Math.round(total * 0.6), endMs - 2200);

  let raw: AgentTimeline = {};
  let source: 'agent' | 'fallback' = 'agent';
  try {
    const r = await runAgent<AgentTimeline>({
      role: 'editor',
      meta: { product: product.id, video: n },
      name: `editor-${product.id}-${n}`,
      systemPrompt: loadPrompt('video-editor.system.md'),
      prompt: loadPrompt('video-editor.user.md', {
        n, angle: script.kat_narracji, durationMs: total, shopName: cfg.shopName, accent: cfg.video.accentColor,
        product: productBrief(product), media: mediaList.join('\n'),
        sentences: sents.map((s) => `[${s.startMs}–${s.endMs}] ${s.text}`).join('\n'),
        preset: preset.id, presetLabel: preset.label, presetDescription: preset.description, opening: preset.opening,
        cutMin: (preset.cutMinMs / 1000).toFixed(1), cutMax: (Math.min(3000, preset.cutMaxMs) / 1000).toFixed(1),
        motions: [...new Set(preset.motions)].join(', '), transitions: [...new Set(preset.transitions)].join(', '),
        captionStyle: preset.caption.style, ctaStartMs: ctaDefault,
        music: musicTracks.length ? musicTracks.map((t) => `- ${t}`).join('\n') : '(muzyka wyłączona — film bez muzyki, pomiń pole music)',
        ctaHeadline: ctaHeadline() ?? '(dowolny, maks. 4 słowa)',
        voiceSpeed: String(cfg.video.voiceSpeed ?? 1.1), voiceSpeedMax: String(cfg.video.voiceSpeedMax ?? 1.2),
      }),
    });
    raw = r.data;
  } catch (e) {
    log.warn(`Film ${n}: agent montażu zawiódł (${errInfo(e).message}) — używam montażu awaryjnego`);
    source = 'fallback';
  }

  // Voice-over tempo chosen by the editor (default video.voiceSpeed, 1.0–video.voiceSpeedMax), capped so
  // speech never gets unnaturally fast (≤ ~18 characters/s incl. an earlier TTS speed-up).
  const cfgSpeed = Number(cfg.video.voiceSpeed ?? 1.1);
  const maxSpeed = Math.max(1, Number(cfg.video.voiceSpeedMax ?? 1.2));
  const wanted = Number.isFinite(Number(raw.voiceSpeed)) && Number(raw.voiceSpeed) > 0 ? Number(raw.voiceSpeed) : cfgSpeed;
  const naturalCap = Math.max(1, (18 * total) / 1000 / Math.max(1, script.tekst.replace(/\s+/g, ' ').length));
  const speed = Math.round(Math.min(maxSpeed, naturalCap, Math.max(1, wanted)) * 100) / 100;
  // Everything the agent planned on the original audio is rescaled to the faster voice.
  const sc = (ms: number) => Math.round(ms / speed);
  const words = speed === 1 ? voice.words : voice.words.map((w) => ({ ...w, startMs: sc(w.startMs), endMs: sc(w.endMs) }));
  const T = sc(total);
  const endS = T + cfg.video.tailMs;
  const ctaDefaultS = Math.max(Math.round(T * 0.6), endS - 2200);
  if (speed !== 1) {
    raw.segments = raw.segments?.map((x) => ({ ...x, startMs: sc(Number(x.startMs)), endMs: sc(Number(x.endMs)) }));
    if (raw.cta?.startMs) raw.cta.startMs = sc(Number(raw.cta.startMs));
  }

  let segments = normalizeTimeline(raw, product.media, words, T, preset, landscape);
  if (!segments || segments.length < 3) {
    if (source === 'agent') log.warn(`Film ${n}: timeline agenta nieużywalny — montaż awaryjny`);
    segments = fallbackTimeline(product.media, words, T, preset);
    source = 'fallback';
  }
  segments = segments.map((s) => (s.kind === 'video' && clipMs.has(s.src) ? { ...s, mediaDurationMs: clipMs.get(s.src) } : s));

  // Honesty: on-screen texts may only contain numbers from the product data or the script.
  const factSource = `${productBrief(product)} ${script.tekst} ${cfg.shopName} ${ctaFactText()}`;
  const scriptWords = new Set(words.map((w) => normWord(w.word)));
  const emphasisWords = [...new Set((raw.emphasisWords ?? []).filter((w) => typeof w === 'string' && scriptWords.has(normWord(w))))].slice(0, 6);
  const hookTitle = typeof raw.hookTitle === 'string' && raw.hookTitle.trim().split(/\s+/).length <= 6 && onlyKnownNumbers(raw.hookTitle, factSource) ? raw.hookTitle.trim() : undefined;
  const ctaSubRaw = raw.cta?.sub && onlyKnownNumbers(raw.cta.sub, factSource) ? raw.cta.sub : `${product.name} — ${product.price}`;
  const ctaStart = raw.cta?.startMs && raw.cta.startMs >= endS - 3000 && raw.cta.startMs <= endS - 1800 ? raw.cta.startMs : ctaDefaultS;
  const music = typeof raw.music === 'string' && musicTracks.includes(path.basename(raw.music)) ? path.basename(raw.music) : musicTracks.length ? musicTracks[(n - 1) % musicTracks.length] : undefined;

  const captionStyle = cfg.video.captionStyle && cfg.video.captionStyle !== 'auto' ? pickEnum(cfg.video.captionStyle, CAPTION_STYLES, preset.caption.style) : preset.caption.style;
  const props: TimelineProps = {
    durationMs: T,
    tailMs: cfg.video.tailMs,
    musicVolume: cfg.video.musicVolume,
    words: words,
    segments,
    preset: preset.id,
    captionStyle,
    caption: { ...preset.caption, style: captionStyle },
    accentColor: /^#[0-9a-f]{6}$/i.test(raw.accentColor ?? '') ? raw.accentColor! : cfg.video.accentColor,
    emphasisWords,
    hookTitle,
    cta: {
      // The CTA set in Ustawienia wins over the agent's headline.
      headline: (ctaHeadline() ?? (raw.cta?.headline && onlyKnownNumbers(raw.cta.headline, factSource) ? raw.cta.headline : 'Link w profilu')).slice(0, 40),
      sub: ctaSubRaw.slice(0, 70),
      shopName: cfg.shopName,
      startMs: ctaStart,
    },
  };
  const plan: MontagePlan = {
    preset: preset.id,
    presetLabel: preset.label,
    music,
    voiceSpeed: speed,
    reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 300) : source === 'fallback' ? 'Montaż awaryjny (agent nie dał planu).' : undefined,
    emphasisWords,
    shots: segments.map((s) => ({ plik: path.basename(s.src), od_ms: s.startMs, do_ms: s.endMs, ruch: s.motion, przejscie: s.transition })),
  };
  return { source, props, plan, music, speed };
}

/**
 * Films of one product must not open the same way or share a music track: if two films start
 * with the same shot, the later one opens with a different (not yet used) file; tracks are
 * spread so neighbours differ when there are enough of them.
 */
function diversify(product: Product, designs: Array<{ n: number; props: TimelineProps; plan?: MontagePlan; music?: string; cached?: boolean }>, tracks: string[]) {
  const usedOpen = new Set<string>();
  const usedMusic = new Set<string>();
  // Already saved montages keep their choices and only reserve them.
  for (const d of designs.filter((x) => x.cached)) {
    usedOpen.add(d.props.segments[0]?.src);
    if (d.music) usedMusic.add(d.music);
  }
  for (const d of designs.filter((x) => !x.cached)) {
    const first = d.props.segments[0];
    if (first && usedOpen.has(first.src) && product.media.length > 1) {
      const alt = product.media.find((m) => !usedOpen.has(`media/${m.file}`) && `media/${m.file}` !== d.props.segments[1]?.src);
      if (alt) {
        d.props.segments[0] = { ...first, src: `media/${alt.file}`, kind: alt.kind, mediaDurationMs: undefined };
        if (d.plan) {
          d.plan.shots[0] = { ...d.plan.shots[0], plik: alt.file };
          d.plan.reason = `${d.plan.reason ?? ''} (Otwarcie zmienione automatycznie na ${alt.file}, bo inny film tego produktu zaczyna się od ${path.basename(first.src)}.)`.trim();
        }
        log.info(`Film ${d.n}: inne ujęcie otwierające (${alt.file}), żeby filmy nie startowały tak samo`);
      }
    }
    usedOpen.add(d.props.segments[0]?.src);
    if (d.music && usedMusic.has(d.music) && tracks.length > usedMusic.size) {
      d.music = tracks.find((t) => !usedMusic.has(t)) ?? d.music;
      if (d.plan) d.plan.music = d.music;
    }
    if (d.music) usedMusic.add(d.music);
  }
}

export async function runVideoStage(product: Product, nums: number[]): Promise<number[]> {
  const cfg = loadConfig();
  const todo = nums.filter((n) => !(state.video(product.id, n).video.status === 'done' && fs.existsSync(videoPath(product.id, n))));
  if (!todo.length) {
    log.info('Wszystkie filmy już wyrenderowane — pomijam (wznowienie).');
    return nums;
  }

  // 0) Clips/photos with overlaid text (subtitles, watermarks) → cleaned copies (reused later).
  product = await cleanProductMedia(product);

  // 1) Editing agents in parallel: one agent per video designs its montage.
  log.info(`Projektuję montaż ${todo.length} filmów równolegle (agenci montażu, presety: ${todo.map((n) => presetFor(n).id).join(', ')})`);
  // Background music only when switched on (Ustawienia → Wideo → Muzyka w tle).
  const tracks = cfg.video.music ? listMusic() : [];
  type Design = { n: number; source: string; props: TimelineProps; plan?: MontagePlan; music?: string; speed: number; cached: boolean };
  const designs = await pool(todo, cfg.agents.parallel, async (n): Promise<Design> => {
    const tlFile = timelinePath(product.id, n);
    if (fs.existsSync(tlFile)) {
      const t = readJson<{ source: string; props: TimelineProps; plan?: MontagePlan; music?: string; voiceSpeed?: number }>(tlFile);
      return { n, source: t.source, props: t.props, plan: t.plan, music: t.music ?? (tracks.length ? tracks[(n - 1) % tracks.length] : undefined), speed: t.voiceSpeed ?? 1, cached: true };
    }
    const voice = readJson<VoiceMeta>(voiceMetaPath(product.id, n));
    const d = await designTimeline(product, n, voice, tracks);
    return { n, source: d.source, props: d.props, plan: d.plan, music: d.music, speed: d.speed, cached: false };
  });

  // Make the films of this product differ (opening shot, music), then save the plans.
  const ok = designs.filter((d): d is PromiseFulfilledResult<Design> => d.status === 'fulfilled').map((d) => d.value);
  diversify(product, ok, tracks);
  for (const d of ok.filter((x) => !x.cached)) {
    writeJsonAtomic(timelinePath(product.id, d.n), { source: d.source, angle: angleFor(d.n).name, preset: d.props.preset, music: d.music, voiceSpeed: d.speed, plan: d.plan, props: d.props });
    emit('timeline.ready', { product: product.id, video: d.n, source: d.source, shots: d.props.segments.length, preset: d.plan?.presetLabel, music: d.music });
    log.ok(`Film ${d.n}: montaż gotowy (${d.props.segments.length} ujęć, styl: ${d.plan?.presetLabel}, lektor ×${d.speed}, muzyka: ${d.music ?? 'brak'}, źródło: ${d.source})${d.plan?.reason ? ` — ${d.plan.reason}` : ''}`);
  }

  // 2) Bundle once, render with limited parallelism, QA each file, re-render failures (max N).
  // Faster voice-over (tempo chosen by the editor): ffmpeg atempo keeps the pitch; one file per tempo.
  const audioFor = new Map<number, string>();
  for (const d of ok) {
    const src = voicePath(product.id, d.n);
    if (!d.speed || d.speed === 1) {
      audioFor.set(d.n, src);
      continue;
    }
    // always rebuilt from the current voice-over (a new script must never reuse an old fast copy)
    const fast = src.replace(/\.mp3$/, `.x${d.speed.toFixed(2)}.mp3`);
    {
      const r = await run(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', src, '-filter:a', `atempo=${d.speed}`, '-b:a', '160k', fast]);
      if (r.code !== 0) {
        log.warn(`Film ${d.n}: nie udało się przyspieszyć lektora (${r.stderr.slice(-160)}) — oryginalne tempo`);
        audioFor.set(d.n, src);
        continue;
      }
    }
    audioFor.set(d.n, fast);
  }
  const { serveUrl } = await prepareBundle(product, todo.map((n) => audioFor.get(n) ?? voicePath(product.id, n)));
  await pool(todo, cfg.video.renderParallel, async (n, i) => {
    const d = designs[i];
    if (d.status === 'rejected') {
      await state.step(product.id, n, 'video', { status: 'failed', error: errInfo(d.reason) });
      return;
    }
    const props: VideoProps = { ...d.value.props, audioSrc: `audio/${path.basename(audioFor.get(n) ?? voicePath(product.id, n))}`, musicSrc: d.value.music && tracks.includes(d.value.music) ? `music/${d.value.music}` : undefined };
    const target = videoPath(product.id, n);
    const expected = props.durationMs + props.tailMs;
    for (let attempt = 0; attempt <= cfg.video.maxRerenders; attempt++) {
      const tmp = tmpPathFor(target) + '.mp4';
      try {
        await state.step(product.id, n, 'video', { status: 'running', attempts: attempt + 1 });
        await renderVideo(serveUrl, props, tmp, `video_${n}`, { product: product.id, video: n, attempt });
        const qa = await qaVideo(tmp, expected);
        // Montage QA: first shot at 0 s, no shot longer than 4 s without movement (plan + rendered frames).
        const montage = qaTimeline(props.segments, props.durationMs);
        const freezes = await detectFreezes(tmp, 4).catch(() => [] as Array<{ startMs: number; durationMs: number }>);
        for (const f of freezes) montage.push(`obraz stoi ${(f.durationMs / 1000).toFixed(1)} s od ${(f.startMs / 1000).toFixed(1)} s`);
        Object.assign(qa, { montage, ok: qa.ok && !montage.length, problems: [...qa.problems, ...montage] });
        assertQa(qa);
        if (fs.existsSync(target)) fs.renameSync(target, target.replace(/\.mp4$/, `.old-${Date.now()}.mp4`));
        moveNoOverwrite(tmp, target);
        await state.step(product.id, n, 'video', { status: 'done', path: target, qa, error: undefined });
        emit('video.ready', { product: product.id, video: n, path: target, qa });
        log.ok(`video_${n}.mp4 ✓ QA (${qa.width}x${qa.height}, ${qa.fps?.toFixed(0)} fps, ${(qa.durationMs! / 1000).toFixed(2)} s, audio)`);
        return;
      } catch (e) {
        fs.rmSync(tmp, { force: true });
        const info = errInfo(e);
        log.warn(`video_${n}: próba ${attempt + 1}/${cfg.video.maxRerenders + 1} nieudana: ${info.code} ${info.message}`);
        if (attempt === cfg.video.maxRerenders) await state.step(product.id, n, 'video', { status: 'failed', error: info });
      }
    }
  });
  return nums.filter((n) => state.video(product.id, n).video.status === 'done');
}

