import React from 'react';
import { Composition } from 'remotion';
import { ProductVideo, calculateMetadata } from './ProductVideo';
import type { VideoProps } from '../shared/types';

// Studio preview defaults; the pipeline always passes real inputProps.
const defaults: VideoProps = {
  durationMs: 6000,
  tailMs: 500,
  audioSrc: 'audio/voice_1.mp3',
  musicVolume: 0.08,
  words: [
    { word: 'To', startMs: 200, endMs: 400 },
    { word: 'jest', startMs: 400, endMs: 700 },
    { word: 'podgląd.', startMs: 700, endMs: 1400 },
  ],
  segments: [],
  captionStyle: 'pop',
  caption: { style: 'pop', position: 'lower', maxWords: 3, uppercase: true, textColor: '#FFFFFF' },
  accentColor: '#FFD400',
  emphasisWords: [],
  cta: { headline: 'Link w bio', sub: 'Produkt — 79 zł', shopName: 'Sklep', startMs: 4000 },
};

export const RemotionRoot: React.FC = () => (
  <Composition
    id="ProductVideo"
    component={ProductVideo}
    width={1080}
    height={1920}
    fps={30}
    durationInFrames={210}
    defaultProps={defaults}
    calculateMetadata={calculateMetadata}
  />
);
