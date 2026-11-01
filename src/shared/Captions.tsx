import React, { useMemo } from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { SAFE, type CaptionLook, type CaptionStyle, type Word } from './types';
import { fontFamily } from './fonts';

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export const DEFAULT_CAPTION: CaptionLook = { style: 'pop', position: 'lower', maxWords: 3, uppercase: true, textColor: '#FFFFFF' };

/** Group words into short on-screen chunks (max N words, break after punctuation or pauses). */
export function chunkWords(words: Word[], maxWords = 3): Word[][] {
  const chunks: Word[][] = [];
  let cur: Word[] = [];
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    const pause = next ? next.startMs - w.endMs > 350 : true;
    if (cur.length >= maxWords || /[.,!?;:…]$/.test(w.word) || pause) {
      chunks.push(cur);
      cur = [];
    }
  });
  if (cur.length) chunks.push(cur);
  return chunks;
}

/**
 * Font size that keeps a chunk within 2 lines in a 920 px wide box.
 * Montserrat Black uppercase ≈ 0.72 em per character, lowercase ≈ 0.62 em.
 */
export function fitFontSize(chunk: Word[], uppercase: boolean, base: number): number {
  const perChar = uppercase ? 0.72 : 0.62;
  const width = 920;
  const longest = Math.max(...chunk.map((w) => w.word.length));
  const total = chunk.reduce((a, w) => a + w.word.length, 0) + (chunk.length - 1) * 0.6;
  // two lines of `width`, and the longest single word must fit on one line
  const byTotal = (2 * width) / (Math.max(1, total) * perChar * 1.08);
  const byWord = width / (Math.max(1, longest) * perChar * 1.05);
  return Math.round(Math.max(52, Math.min(base, byTotal, byWord)));
}

/** Top edge of the caption box: always inside the safe zone (2 lines end above the bottom 20%). */
const TOP: Record<CaptionLook['position'], number> = { center: 0.42 * 1920, lower: 0.6 * 1920 };

/** Word-by-word captions synced to the TTS timestamps: big, high-contrast, max 2 lines. */
export const Captions: React.FC<{ words: Word[]; style: CaptionStyle; accent: string; emphasis: string[]; look?: CaptionLook }> = ({ words, style, accent, emphasis, look }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const ms = (frame / fps) * 1000;
  const lk = { ...DEFAULT_CAPTION, ...look, style: look?.style ?? style };
  const chunks = useMemo(() => chunkWords(words, lk.maxWords), [words, lk.maxWords]);
  const emph = useMemo(() => new Set(emphasis.map(norm)), [emphasis]);

  const chunk = chunks.find((c, i) => ms >= c[0].startMs && ms < (chunks[i + 1]?.[0].startMs ?? c[c.length - 1].endMs + 400));
  if (!chunk) return null;
  const chunkStartFrame = Math.round((chunk[0].startMs / 1000) * fps);
  const enter = spring({ frame: frame - chunkStartFrame, fps, config: { damping: 14, stiffness: 220 } });
  const size = fitFontSize(chunk, lk.uppercase, lk.position === 'center' ? 104 : 92);
  const top = Math.min(Math.max(TOP[lk.position], SAFE.top), SAFE.bottom - 2 * size * 1.15 - 20);

  return (
    <AbsoluteFill style={{ justifyContent: 'flex-start', alignItems: 'center', top }}>
      <div
        style={{
          display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: `4px ${Math.round(size * 0.3)}px`, maxWidth: 1000, padding: '0 40px',
          transform: `scale(${interpolate(enter, [0, 1], [0.8, 1])})`, opacity: enter,
        }}
      >
        {chunk.map((w, i) => {
          const active = ms >= w.startMs && ms < w.endMs + 60;
          const spoken = ms >= w.startMs;
          const isEmph = emph.has(norm(w.word));
          const wFrame = Math.round((w.startMs / 1000) * fps);
          const pop = lk.style === 'pop' && active ? spring({ frame: frame - wFrame, fps, config: { damping: 10, stiffness: 300 } }) : 0;
          const color = isEmph || active || (lk.style === 'karaoke' && spoken) ? accent : lk.textColor;
          const text = w.word.replace(/[,;:]$/, '');
          return (
            <span
              key={i}
              style={{
                fontFamily, fontWeight: 900, fontSize: isEmph ? Math.round(size * 1.12) : size, lineHeight: 1.12,
                textTransform: lk.uppercase ? 'uppercase' : 'none', color,
                WebkitTextStroke: `${Math.round(size * 0.15)}px #000`, paintOrder: 'stroke fill', textShadow: '0 8px 24px rgba(0,0,0,0.55)',
                transform: `scale(${1 + pop * 0.08 + (isEmph && active ? 0.06 : 0)}) rotate(${active && lk.style === 'pop' ? -2 : 0}deg)`,
                display: 'inline-block',
                ...(lk.style === 'box' && active ? { background: accent, color: '#000', WebkitTextStroke: '0px', borderRadius: 18, padding: '0 14px' } : {}),
              }}
            >
              {text}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
