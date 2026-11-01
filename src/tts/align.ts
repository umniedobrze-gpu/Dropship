import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../core/config.js';
import { paths } from '../core/paths.js';
import { run } from '../core/media.js';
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
