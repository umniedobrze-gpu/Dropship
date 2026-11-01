import React from 'react';
import { AbsoluteFill, Img, Loop, OffthreadVideo, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig, Easing } from 'remotion';
import type { Motion, Segment, Transition } from './types';

export const TRANSITION_FRAMES = 8;

/** Ken Burns style movement across the whole visible span of the clip. */
function motionTransform(motion: Motion, frame: number, total: number, fps: number): string {
  const t = interpolate(frame, [0, Math.max(1, total)], [0, 1], { extrapolateRight: 'clamp', easing: Easing.inOut(Easing.quad) });
  switch (motion) {
    case 'zoom-in':
      return `scale(${1.02 + 0.16 * t})`;
    case 'zoom-out':
      return `scale(${1.18 - 0.16 * t})`;
    case 'pan-left':
      return `scale(1.18) translateX(${interpolate(t, [0, 1], [5, -5])}%)`;
    case 'pan-right':
      return `scale(1.18) translateX(${interpolate(t, [0, 1], [-5, 5])}%)`;
    case 'punch': {
      const s = spring({ frame, fps, config: { damping: 12, stiffness: 180 } });
      return `scale(${1.3 - 0.22 * s + 0.04 * t})`;
    }
    default:
      return `scale(${1.02 + 0.03 * t})`;
  }
}

/** Entering transition, drawn over the previous clip during the first TRANSITION_FRAMES. */
function transitionStyle(tr: Transition, frame: number): React.CSSProperties {
  if (tr === 'cut') return {};
  const p = interpolate(frame, [0, TRANSITION_FRAMES], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
  switch (tr) {
    case 'fade':
      return { opacity: p };
    case 'slide-up':
      return { transform: `translateY(${(1 - p) * 100}%)` };
    case 'slide-left':
      return { transform: `translateX(${(1 - p) * 100}%)` };
    case 'zoom':
      return { opacity: p, transform: `scale(${1.35 - 0.35 * p})` };
    case 'whip':
      return { transform: `translateX(${(1 - p) * -110}%)`, filter: `blur(${(1 - p) * 30}px)` };
    default:
      return {};
  }
}

const Media: React.FC<{ seg: Segment; style: React.CSSProperties }> = ({ seg, style }) => {
  const { fps } = useVideoConfig();
  if (seg.kind === 'video') {
    const v = <OffthreadVideo src={staticFile(seg.src)} muted style={style} />;
    const clipFrames = seg.mediaDurationMs ? Math.max(1, Math.floor((seg.mediaDurationMs / 1000) * fps)) : 0;
    return clipFrames ? <Loop durationInFrames={clipFrames}>{v}</Loop> : v;
  }
  return <Img src={staticFile(seg.src)} style={style} />;
};

/** One visual segment: blurred background fill + moving foreground + entering transition. */
export const MediaClip: React.FC<{ seg: Segment; visibleFrames: number }> = ({ seg, visibleFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fill: React.CSSProperties = { width: '100%', height: '100%', objectFit: 'cover' };
  return (
    <AbsoluteFill style={{ overflow: 'hidden', ...transitionStyle(seg.transition, frame) }}>
      {seg.fit === 'contain' && (
        <AbsoluteFill style={{ filter: 'blur(40px) brightness(0.55)', transform: 'scale(1.2)' }}>
          <Media seg={seg} style={fill} />
        </AbsoluteFill>
      )}
      <AbsoluteFill style={{ transform: motionTransform(seg.motion, frame, visibleFrames, fps) }}>
        <Media seg={seg} style={{ ...fill, objectFit: seg.fit }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
