import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../core/config.js';
import { paths } from '../core/paths.js';
import { run, ffmpegPath } from '../core/media.js';
import type { WordTimestamp } from './types.js';

const norm = (w: string) => w.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');

/**
 * Map engine word timings onto the script's own words so captions keep the script's
 * spelling and punctuation. Unmatched words get interpolated between matched neighbours.
 */
export function mapToScript(scriptText: string, timed: WordTimestamp[], durationMs: number): WordTimestamp[] {
  const words = scriptText.split(/\s+/).filter(Boolean);
  const out: (WordTimestamp | null)[] = words.map(() => null);
  let j = 0;
  for (let i = 0; i < words.length; i++) {
    const target = norm(words[i]);
    if (!target) continue;
    for (let k = j; k < Math.min(timed.length, j + 4); k++) {
      const t = norm(timed[k].word);
      if (t === target || (t.length > 2 && (target.startsWith(t) || t.startsWith(target)))) {
        out[i] = { word: words[i], startMs: timed[k].startMs, endMs: timed[k].endMs };
        j = k + 1;
        break;
      }
    }
  }
  // Interpolate gaps (also covers punctuation-only tokens like "—").
  let i = 0;
  while (i < out.length) {
    if (out[i]) {
      i++;
      continue;
    }
    let e = i;
    while (e < out.length && !out[e]) e++;
    const from = i > 0 ? out[i - 1]!.endMs : 0;
    const to = e < out.length ? out[e]!.startMs : durationMs;
    const step = Math.max(1, (to - from) / (e - i));
    for (let k = i; k < e; k++) out[k] = { word: words[k], startMs: Math.round(from + step * (k - i)), endMs: Math.round(from + step * (k - i + 1)) };
    i = e;
  }
  return normalize(out as WordTimestamp[], durationMs);
}

/** Monotonic, non-overlapping, clamped to audio length. */
export function normalize(words: WordTimestamp[], durationMs: number): WordTimestamp[] {
  let prevEnd = 0;
  return words.map((w) => {
    const startMs = Math.min(Math.max(w.startMs, prevEnd), durationMs);
    const endMs = Math.min(Math.max(w.endMs, startMs + 40), durationMs);
    prevEnd = startMs;
    return { word: w.word, startMs, endMs };
  });
}

/** Proportional-to-length estimate: last resort when no engine timings and no aligner. */
export function estimate(scriptText: string, durationMs: number): WordTimestamp[] {
  const words = scriptText.split(/\s+/).filter(Boolean);
  const weights = words.map((w) => Math.max(2, norm(w).length) + (/[.,!?;:]$/.test(w) ? 3 : 0));
  const total = weights.reduce((a, b) => a + b, 0);
  const lead = Math.min(150, durationMs * 0.02);
  const usable = durationMs - lead * 2;
  let t = lead;
  return words.map((w, i) => {
    const len = (weights[i] / total) * usable;
    const r = { word: w, startMs: Math.round(t), endMs: Math.round(t + len) };
    t += len;
    return r;
  });
}

/** Forced alignment with faster-whisper (optional dependency). Returns null if unavailable. */
export async function whisperAlign(audioFile: string, scriptText: string, workDir: string): Promise<WordTimestamp[] | null> {
  const cfg = loadConfig().tts;
  const textFile = path.join(workDir, 'align.txt');
  const out = path.join(workDir, 'align.json');
  fs.writeFileSync(textFile, scriptText, 'utf8');
  try {
    const r = await run(cfg.python, [path.join(paths.python, 'align.py'), '--audio', audioFile, '--text-file', textFile, '--out', out, '--model', cfg.alignment.whisperModel, '--device', cfg.alignment.device], { timeoutMs: 600000 });
    if (r.code !== 0) return null;
    return (JSON.parse(fs.readFileSync(out, 'utf8')).words ?? null) as WordTimestamp[] | null;
  } catch {
    return null;
  }
}

/**
 * Better estimate when the engine gives no timings and faster-whisper is missing:
 * find pauses in the audio (ffmpeg silencedetect) and pin sentence/clause boundaries to them,
 * then distribute words proportionally inside each piece. Keeps captions in sync per sentence.
 */
export async function estimateWithPauses(audioFile: string, scriptText: string, durationMs: number): Promise<WordTimestamp[] | null> {
  const r = await run(ffmpegPath(), ['-hide_banner', '-i', audioFile, '-af', 'silencedetect=noise=-35dB:d=0.18', '-f', 'null', '-'], { timeoutMs: 60000 }).catch(() => null);
  if (!r) return null;
  const starts = [...r.stderr.matchAll(/silence_start: ([\d.]+)/g)].map((m) => parseFloat(m[1]) * 1000);
  const ends = [...r.stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => parseFloat(m[1]) * 1000);
  const pauses = starts.map((s, i) => ({ s, e: ends[i] ?? durationMs })).filter((p) => p.e > p.s);
  // speech span = from end of leading silence to start of trailing silence
  const lead = pauses.length && pauses[0].s < 50 ? pauses.shift()!.e : 0;
  const tail = pauses.length && pauses[pauses.length - 1].e > durationMs - 50 ? pauses.pop()!.s : durationMs;

  const words = scriptText.split(/\s+/).filter(Boolean);
  // break candidates: after sentence end (strong) or comma etc. (weak)
  const breaks = words.map((w, i) => (i === words.length - 1 ? 0 : /[.!?…]$/.test(w) ? 2 : /[,;:—–-]$/.test(w) ? 1 : 0));
  const strong = breaks.map((b, i) => (b === 2 ? i : -1)).filter((i) => i >= 0);
  if (!pauses.length) return null;
  // Pick the longest pauses, as many as sentence breaks (then weak breaks), in time order.
  const want = Math.min(pauses.length, strong.length + breaks.filter((b) => b === 1).length);
  const chosenPauses = [...pauses].sort((a, b) => b.e - b.s - (a.e - a.s)).slice(0, want).sort((a, b) => a.s - b.s);
  const breakIdx = (chosenPauses.length <= strong.length ? strong : breaks.map((b, i) => (b ? i : -1)).filter((i) => i >= 0));
  // If counts differ, spread pauses over breaks by relative text position.
  const weights = words.map((w) => Math.max(2, norm(w).length) + (/[.,!?;:]$/.test(w) ? 2 : 0));
  const totalW = weights.reduce((x, y) => x + y, 0);
  const cumAt = (i: number) => weights.slice(0, i + 1).reduce((x, y) => x + y, 0) / totalW;
  const span = tail - lead;
  const pins: Array<{ wordIdx: number; endMs: number; nextStartMs: number }> = [];
  for (const p of chosenPauses) {
    const rel = (p.s - lead) / Math.max(1, span);
    let best = -1;
    let d = Infinity;
    for (const bi of breakIdx) {
      if (pins.some((x) => x.wordIdx >= bi)) continue;
      const dd = Math.abs(cumAt(bi) - rel);
      if (dd < d) (d = dd), (best = bi);
    }
    if (best >= 0 && d < 0.2) pins.push({ wordIdx: best, endMs: p.s, nextStartMs: p.e });
  }
  pins.sort((a, b) => a.wordIdx - b.wordIdx);
  const out: WordTimestamp[] = [];
  let from = 0;
  let t0 = lead;
  for (const pin of [...pins, { wordIdx: words.length - 1, endMs: tail, nextStartMs: tail }]) {
    const seg = words.slice(from, pin.wordIdx + 1);
    const ws = weights.slice(from, pin.wordIdx + 1);
    const sw = ws.reduce((x, y) => x + y, 0) || 1;
    let t = t0;
    seg.forEach((w, k) => {
      const len = (ws[k] / sw) * Math.max(1, pin.endMs - t0);
      out.push({ word: w, startMs: Math.round(t), endMs: Math.round(t + len) });
      t += len;
    });
    from = pin.wordIdx + 1;
    t0 = pin.nextStartMs;
  }
  return out.length === words.length ? normalize(out, durationMs) : null;
}
