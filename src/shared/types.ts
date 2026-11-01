/** Contract between the editing agents (timeline JSON) and the Remotion composition. */
export type Motion = 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'punch' | 'static';
export type Transition = 'cut' | 'fade' | 'slide-up' | 'slide-left' | 'zoom' | 'whip';
export type CaptionStyle = 'pop' | 'karaoke' | 'box';

export const MOTIONS: Motion[] = ['zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'punch', 'static'];
export const TRANSITIONS: Transition[] = ['cut', 'fade', 'slide-up', 'slide-left', 'zoom', 'whip'];
export const CAPTION_STYLES: CaptionStyle[] = ['pop', 'karaoke', 'box'];

export interface Word {
  word: string;
  startMs: number;
  endMs: number;
}

export interface Segment {
  startMs: number;
  endMs: number;
  /** path relative to the Remotion public dir, e.g. "media/03-lampa.jpg" */
  src: string;
  kind: 'image' | 'video';
  motion: Motion;
  transition: Transition;
  fit: 'cover' | 'contain';
  /** for videos: clip length, used to loop short clips */
  mediaDurationMs?: number;
}

export interface VideoPropsBase {
  durationMs: number;
  tailMs: number;
  audioSrc: string;
  musicSrc?: string;
  musicVolume: number;
  words: Word[];
  segments: Segment[];
  captionStyle: CaptionStyle;
  accentColor: string;
  emphasisWords: string[];
  hookTitle?: string;
  cta: { headline: string; sub: string; shopName: string; startMs: number };
}

/** Remotion requires props to be a plain record. */
export type VideoProps = VideoPropsBase & Record<string, unknown>;
export type TimelineProps = Omit<VideoPropsBase, 'audioSrc' | 'musicSrc'>;
