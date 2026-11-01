import React from 'react';
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useVideoConfig } from 'remotion';
import { MediaClip, TRANSITION_FRAMES } from './MediaClip';
import type { Segment } from './types';

/** Visual track: each segment overlaps the next one by the transition length. */
export const VisualTrack: React.FC<{ segments: Segment[] }> = ({ segments }) => {
  const { fps, durationInFrames } = useVideoConfig();
  const f = (ms: number) => Math.round((ms / 1000) * fps);
  return (
    <AbsoluteFill style={{ backgroundColor: '#000' }}>
      {segments.map((seg, i) => {
        const from = f(seg.startMs);
        const isLast = i === segments.length - 1;
        const end = isLast ? durationInFrames : f(seg.endMs) + TRANSITION_FRAMES;
        const dur = Math.max(1, end - from);
        return (
          <Sequence key={i} from={from} durationInFrames={dur} layout="none">
            <MediaClip seg={seg} visibleFrames={dur} />
          </Sequence>
        );
      })}
      {/* subtle vignette + bottom gradient to keep captions readable on bright footage */}
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse at center, rgba(0,0,0,0) 55%, rgba(0,0,0,0.45) 100%)' }} />
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0) 50%, rgba(0,0,0,0.35) 75%, rgba(0,0,0,0.1) 100%)' }} />
    </AbsoluteFill>
  );
};

/** Background music, ducked under the voice, fading in/out. */
export const Music: React.FC<{ src: string; volume: number }> = ({ src, volume }) => {
  const { fps, durationInFrames } = useVideoConfig();
  return (
    <Audio
      src={staticFile(src)}
      loop
      volume={(fr) =>
        volume *
        interpolate(fr, [0, fps, durationInFrames - fps, durationInFrames], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
      }
    />
  );
};
