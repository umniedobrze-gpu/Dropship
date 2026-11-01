import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { fontFamily } from './fonts';
import { SAFE } from './types';

/** End screen: call to action + shop name. Rendered inside a Sequence starting at cta.startMs. */
export const Cta: React.FC<{ headline: string; sub: string; shopName: string; accent: string }> = ({ headline, sub, shopName, accent }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const inP = spring({ frame, fps, config: { damping: 14, stiffness: 160 } });
  const pulse = 1 + 0.04 * Math.sin((frame / fps) * Math.PI * 3);
  const arrowY = Math.sin((frame / fps) * Math.PI * 4) * 14;
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0.35) 45%, rgba(0,0,0,0) 60%)', opacity: inP }} />
      <AbsoluteFill style={{ alignItems: 'center', paddingTop: SAFE.top + 60, fontFamily, color: '#fff', textAlign: 'center' }}>
        <div style={{ fontSize: 44, fontWeight: 700, letterSpacing: 6, textTransform: 'uppercase', opacity: interpolate(inP, [0, 1], [0, 0.9]) }}>{shopName}</div>
        <div
          style={{
            marginTop: 36, padding: '30px 56px', borderRadius: 34, background: accent, color: '#000', fontSize: 78, fontWeight: 900,
            textTransform: 'uppercase', maxWidth: 940, lineHeight: 1.05, boxShadow: '0 20px 60px rgba(0,0,0,0.45)',
            transform: `translateY(${interpolate(inP, [0, 1], [-120, 0])}px) scale(${inP * pulse})`,
          }}
        >
          {headline}
        </div>
        <div style={{ marginTop: 34, fontSize: 50, fontWeight: 800, maxWidth: 900, opacity: inP, textShadow: '0 6px 20px rgba(0,0,0,0.7)' }}>{sub}</div>
        <div style={{ marginTop: 30, fontSize: 90, fontWeight: 900, color: accent, transform: `translateY(${arrowY}px)`, opacity: inP }}>↓</div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/** Short title over the opening seconds (agent-chosen, 2–5 words). */
export const HookTitle: React.FC<{ text: string; accent: string; durationFrames: number }> = ({ text, accent, durationFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const inP = spring({ frame, fps, config: { damping: 12, stiffness: 200 } });
  const out = interpolate(frame, [durationFrames - 8, durationFrames], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ alignItems: 'center', paddingTop: SAFE.top + 30 }}>
      <div
        style={{
          fontFamily, fontWeight: 900, fontSize: 70, textTransform: 'uppercase', color: '#000', background: '#fff', padding: '16px 34px',
          borderRadius: 20, maxWidth: 900, textAlign: 'center', lineHeight: 1.1, borderBottom: `10px solid ${accent}`,
          transform: `scale(${inP}) rotate(-2deg)`, opacity: out,
        }}
      >
        {text}
      </div>
    </AbsoluteFill>
  );
};
