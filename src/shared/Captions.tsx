import React, { useMemo } from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { CaptionStyle, Word } from './types';
import { fontFamily } from './fonts';

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Group words into short on-screen chunks (max 3 words, break after punctuation or pauses). */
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

/** Word-by-word captions synced to the TTS timestamps: big, high-contrast, TikTok style. */
export const Captions: React.FC<{ words: Word[]; style: CaptionStyle; accent: string; emphasis: string[] }> = ({ words, style, accent, emphasis }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const ms = (frame / fps) * 1000;
  const chunks = useMemo(() => chunkWords(words), [words]);
  const emph = useMemo(() => new Set(emphasis.map(norm)), [emphasis]);

  const chunk = chunks.find((c, i) => ms >= c[0].startMs && ms < (chunks[i + 1]?.[0].startMs ?? c[c.length - 1].endMs + 400));
  if (!chunk) return null;
  const chunkStartFrame = Math.round((chunk[0].startMs / 1000) * fps);
  const enter = spring({ frame: frame - chunkStartFrame, fps, config: { damping: 14, stiffness: 220 } });

  return (
    <AbsoluteFill style={{ justifyContent: 'flex-start', alignItems: 'center', top: '58%' }}>
      <div
        style={{
          display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '4px 30px', maxWidth: 960, padding: '0 40px',
          transform: `scale(${interpolate(enter, [0, 1], [0.8, 1])})`, opacity: enter,
        }}
      >
        {chunk.map((w, i) => {
          const active = ms >= w.startMs && ms < w.endMs + 60;
          const spoken = ms >= w.startMs;
          const isEmph = emph.has(norm(w.word));
          const wFrame = Math.round((w.startMs / 1000) * fps);
          const pop = style === 'pop' && active ? spring({ frame: frame - wFrame, fps, config: { damping: 10, stiffness: 300 } }) : 0;
          const color = active || (style === 'karaoke' && spoken) ? accent : isEmph ? accent : '#FFFFFF';
          return (
            <span
              key={i}
              style={{
                fontFamily, fontWeight: 900, fontSize: isEmph ? 104 : 92, lineHeight: 1.12, textTransform: 'uppercase', color,
                WebkitTextStroke: '14px #000', paintOrder: 'stroke fill', textShadow: '0 8px 24px rgba(0,0,0,0.55)',
                transform: `scale(${1 + pop * 0.08}) rotate(${active && style === 'pop' ? -2 : 0}deg)`,
                display: 'inline-block',
                ...(style === 'box' && active ? { background: accent, color: '#000', WebkitTextStroke: '0px', borderRadius: 18, padding: '0 14px' } : {}),
              }}
            >
              {w.word.replace(/[,;:]$/, '')}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
