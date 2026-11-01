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
import { probe } from '../core/media.js';
import { productBrief, type MediaFile, type Product } from '../core/product.js';
import { runAgent, loadPrompt } from '../agents/runner.js';
import { prepareBundle, renderVideo, qaVideo, assertQa } from '../render/render.js';
import { CAPTION_STYLES, MOTIONS, TRANSITIONS, type Segment, type TimelineProps, type VideoProps, type Word } from '../shared/types.js';
import type { VoiceMeta } from '../tts/types.js';
import { readScript, angleFor } from './scripts.js';
import { voiceMetaPath, voicePath } from './voiceover.js';

const log = logger('etap3:wideo');

export const videoPath = (p: string, n: number) => paths.out(p, 'video', `video_${n}.mp4`);
export const timelinePath = (p: string, n: number) => paths.out(p, 'timeline', `timeline_${n}.json`);

interface AgentTimeline {
  segments?: Array<{ startMs: number; endMs: number; media: string; motion?: string; transition?: string; fit?: string }>;
  captionStyle?: string;
  accentColor?: string;
  emphasisWords?: string[];
  hookTitle?: string;
  cta?: { headline?: string; sub?: string; startMs?: number };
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

/**
 * Turn whatever the agent returned into a valid, gap-free timeline:
 * known media only, contiguous coverage of [0, total], cuts snapped to word starts,
 * 0.6–3.5 s per shot, no identical shots back to back.
 */
export function normalizeTimeline(raw: AgentTimeline, media: MediaFile[], words: Word[], totalMs: number) {
  const byName = new Map(media.map((m) => [m.file.toLowerCase(), m]));
  const starts = words.map((w) => w.startMs);
  const snap = (ms: number) => {
    let best = ms;
    let d = 260;
    for (const s of starts) if (Math.abs(s - ms) < d) (d = Math.abs(s - ms)), (best = s);
    return best;
  };

  let segs = (raw.segments ?? [])
    .map((s) => ({ ...s, m: byName.get(String(s.media ?? '').toLowerCase()) ?? byName.get(path.basename(String(s.media ?? '')).toLowerCase()) }))
    .filter((s) => s.m && Number.isFinite(s.startMs) && Number.isFinite(s.endMs))
    .sort((a, b) => a.startMs - b.startMs)
    .map((s, i) => ({
      startMs: i === 0 ? 0 : snap(Math.max(0, Math.min(totalMs, s.startMs))),
      m: s.m!,
      motion: pickEnum(s.motion, MOTIONS, MOTIONS[i % 4]),
      transition: pickEnum(s.transition, TRANSITIONS, 'cut'),
      fit: s.fit === 'contain' ? ('contain' as const) : ('cover' as const),
    }));
  if (!segs.length) return null;

  // Drop shots shorter than 600 ms (merge into the previous one).
  segs = segs.filter((s, i) => i === 0 || s.startMs - segs[i - 1].startMs >= 600);
  const out: Segment[] = [];
  segs.forEach((s, i) => {
    const end = i + 1 < segs.length ? segs[i + 1].startMs : totalMs;
    // Split shots longer than 3.5 s with a different movement.
    const parts = Math.max(1, Math.ceil((end - s.startMs) / 3500));
    for (let k = 0; k < parts; k++) {
      const a = k === 0 ? s.startMs : snap(s.startMs + ((end - s.startMs) * k) / parts);
      const b = k === parts - 1 ? end : snap(s.startMs + ((end - s.startMs) * (k + 1)) / parts);
      if (b - a < 300) continue;
      out.push({
        startMs: a, endMs: b, src: `media/${s.m.file}`, kind: s.m.kind,
        motion: k === 0 ? s.motion : MOTIONS[(MOTIONS.indexOf(s.motion) + k) % 5],
        transition: k === 0 ? s.transition : 'cut', fit: s.fit,
      });
    }
  });
  // Never the same file twice in a row.
  for (let i = 1; i < out.length; i++)
    if (out[i].src === out[i - 1].src && media.length > 1) {
      const alt = media.find((m) => `media/${m.file}` !== out[i - 1].src && `media/${m.file}` !== out[i + 1]?.src) ?? media[0];
      out[i] = { ...out[i], src: `media/${alt.file}`, kind: alt.kind };
    }
  return out;
}

/** Deterministic montage used when the editing agent fails: cut on sentence/word starts every ~2 s. */
export function fallbackTimeline(media: MediaFile[], words: Word[], totalMs: number): Segment[] {
  const cuts = [0];
  for (const w of words) if (w.startMs - cuts[cuts.length - 1] >= 2000 && totalMs - w.startMs > 900) cuts.push(w.startMs);
  return cuts.map((s, i) => {
    const m = media[i % media.length];
    return {
      startMs: s, endMs: cuts[i + 1] ?? totalMs, src: `media/${m.file}`, kind: m.kind,
      motion: i === 0 ? 'punch' : MOTIONS[i % 5], transition: i === 0 ? 'cut' : (['cut', 'zoom', 'cut', 'slide-up', 'cut', 'whip'] as const)[i % 6], fit: 'cover',
    };
  });
}

async function designTimeline(product: Product, n: number, voice: VoiceMeta): Promise<{ props: TimelineProps; source: 'agent' | 'fallback' }> {
  const cfg = loadConfig();
  const script = readScript(product.id, n);
  const sents = sentences(voice.words);
  const total = voice.durationMs;
  const clipMs = new Map<string, number>();
  const mediaList = await Promise.all(
    product.media.map(async (m) => {
      const desc = m.description ? ` — ${m.description}` : '';
      if (m.kind !== 'video') return `- ${m.file} (zdjęcie)${desc}`;
      const d = await probe(m.abs).then((p) => p.durationMs).catch(() => 0);
      if (d) clipMs.set(`media/${m.file}`, d);
      return `- ${m.file} (wideo, ${(d / 1000).toFixed(1)} s)${desc}`;
    }),
  );
  const lastSentenceStart = sents[sents.length - 1]?.startMs ?? total * 0.8;
  const ctaDefault = Math.min(Math.max(lastSentenceStart, total * 0.6), Math.max(0, total - 1500));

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
      }),
    });
    raw = r.data;
  } catch (e) {
    log.warn(`Film ${n}: agent montażu zawiódł (${errInfo(e).message}) — używam montażu awaryjnego`);
    source = 'fallback';
  }

  let segments = normalizeTimeline(raw, product.media, voice.words, total);
  if (!segments || segments.length < 3) {
    if (source === 'agent') log.warn(`Film ${n}: timeline agenta nieużywalny — montaż awaryjny`);
    segments = fallbackTimeline(product.media, voice.words, total);
    source = 'fallback';
  }
  segments = segments.map((s) => (s.kind === 'video' && clipMs.has(s.src) ? { ...s, mediaDurationMs: clipMs.get(s.src) } : s));
  const ctaStart = raw.cta?.startMs && raw.cta.startMs > total * 0.55 && raw.cta.startMs < total - 1000 ? raw.cta.startMs : ctaDefault;
  return {
    source,
    props: {
      durationMs: total,
      tailMs: cfg.video.tailMs,
      musicVolume: cfg.video.musicVolume,
      words: voice.words,
      segments,
      captionStyle: cfg.video.captionStyle && cfg.video.captionStyle !== 'auto' ? pickEnum(cfg.video.captionStyle, CAPTION_STYLES, 'pop') : pickEnum(raw.captionStyle, CAPTION_STYLES, 'pop'),
      accentColor: /^#[0-9a-f]{6}$/i.test(raw.accentColor ?? '') ? raw.accentColor! : cfg.video.accentColor,
      emphasisWords: (raw.emphasisWords ?? []).filter((w) => typeof w === 'string').slice(0, 10),
      hookTitle: typeof raw.hookTitle === 'string' && raw.hookTitle.split(/\s+/).length <= 6 ? raw.hookTitle : undefined,
      cta: {
        headline: (raw.cta?.headline ?? 'Link w bio').slice(0, 40),
        sub: (raw.cta?.sub ?? `${product.name} — ${product.price}`).slice(0, 70),
        shopName: cfg.shopName,
        startMs: ctaStart,
      },
    },
  };
}

export async function runVideoStage(product: Product, nums: number[]): Promise<number[]> {
  const cfg = loadConfig();
  const todo = nums.filter((n) => !(state.video(product.id, n).video.status === 'done' && fs.existsSync(videoPath(product.id, n))));
  if (!todo.length) {
    log.info('Wszystkie filmy już wyrenderowane — pomijam (wznowienie).');
    return nums;
  }

  // 1) Editing agents in parallel: one agent per video designs its montage.
  log.info(`Projektuję montaż ${todo.length} filmów równolegle (agenci montażu)`);
  const designs = await pool(todo, cfg.agents.parallel, async (n) => {
    const tlFile = timelinePath(product.id, n);
    if (fs.existsSync(tlFile)) return readJson<{ props: TimelineProps }>(tlFile).props;
    const voice = readJson<VoiceMeta>(voiceMetaPath(product.id, n));
    const d = await designTimeline(product, n, voice);
    writeJsonAtomic(tlFile, { source: d.source, angle: angleFor(n).name, props: d.props });
    emit('timeline.ready', { product: product.id, video: n, source: d.source, shots: d.props.segments.length });
    log.ok(`Film ${n}: montaż gotowy (${d.props.segments.length} ujęć, źródło: ${d.source})`);
    return d.props;
  });

  // 2) Bundle once, render with limited parallelism, QA each file, re-render failures (max N).
  const { serveUrl, music } = await prepareBundle(product, todo.map((n) => voicePath(product.id, n)));
  await pool(todo, cfg.video.renderParallel, async (n, i) => {
    const d = designs[i];
    if (d.status === 'rejected') {
      await state.step(product.id, n, 'video', { status: 'failed', error: errInfo(d.reason) });
      return;
    }
    const props: VideoProps = { ...d.value, audioSrc: `audio/voice_${n}.mp3`, musicSrc: music };
    const target = videoPath(product.id, n);
    const expected = props.durationMs + props.tailMs;
    for (let attempt = 0; attempt <= cfg.video.maxRerenders; attempt++) {
      const tmp = tmpPathFor(target) + '.mp4';
      try {
        await state.step(product.id, n, 'video', { status: 'running', attempts: attempt + 1 });
        await renderVideo(serveUrl, props, tmp, `video_${n}`, { product: product.id, video: n, attempt });
        const qa = await qaVideo(tmp, expected);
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

