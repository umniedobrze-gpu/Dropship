import React from 'react';
import { AbsoluteFill, Audio, Sequence, staticFile, useVideoConfig, type CalculateMetadataFunction } from 'remotion';
import { VisualTrack, Music } from '../shared/Background';
import { Captions } from '../shared/Captions';
import { Cta, HookTitle } from '../shared/Cta';
import type { VideoProps } from '../shared/types';

export const ProductVideo: React.FC<VideoProps> = (p) => {
  const { fps, durationInFrames } = useVideoConfig();
  const f = (ms: number) => Math.round((ms / 1000) * fps);
  const ctaFrom = Math.min(f(p.cta.startMs), durationInFrames - 1);
  return (
    <AbsoluteFill style={{ backgroundColor: '#000' }}>
      <VisualTrack segments={p.segments} />
      {p.hookTitle ? (
        <Sequence from={0} durationInFrames={Math.min(f(2600), durationInFrames)} layout="none">
          <HookTitle text={p.hookTitle} accent={p.accentColor} durationFrames={Math.min(f(2600), durationInFrames)} />
        </Sequence>
      ) : null}
      <Sequence from={ctaFrom} layout="none">
        <Cta headline={p.cta.headline} sub={p.cta.sub} shopName={p.cta.shopName} accent={p.accentColor} />
      </Sequence>
      <Captions words={p.words} style={p.captionStyle} accent={p.accentColor} emphasis={p.emphasisWords} look={p.caption} />
      <Audio src={staticFile(p.audioSrc)} />
      {p.musicSrc ? <Music src={p.musicSrc} volume={p.musicVolume} /> : null}
    </AbsoluteFill>
  );
};

export const calculateMetadata: CalculateMetadataFunction<VideoProps> = ({ props }) => ({
  durationInFrames: Math.max(30, Math.ceil(((props.durationMs + props.tailMs) / 1000) * 30)),
  fps: 30,
});
