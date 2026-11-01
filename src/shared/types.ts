/** Contract between the editing agents (timeline JSON) and the Remotion composition. */
export type Motion = 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'punch' | 'handheld' | 'static';
export type Transition = 'cut' | 'fade' | 'slide-up' | 'slide-left' | 'zoom' | 'whip' | 'swipe' | 'glitch';
export type CaptionStyle = 'pop' | 'karaoke' | 'box';
export type CaptionPosition = 'center' | 'lower';

/** Every motion the agent may pick ("static" exists only for old timelines and is never offered). */
export const MOTIONS: Motion[] = ['zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'punch', 'handheld'];
export const TRANSITIONS: Transition[] = ['cut', 'fade', 'slide-up', 'slide-left', 'zoom', 'whip', 'swipe', 'glitch'];
export const CAPTION_STYLES: CaptionStyle[] = ['pop', 'karaoke', 'box'];

/** Format and the platform-UI safe zone (TikTok/Reels/Shorts draw their buttons there). */
export const FRAME = { width: 1080, height: 1920, fps: 30 } as const;
export const SAFE = { top: Math.round(1920 * 0.12), bottom: Math.round(1920 * 0.8) } as const; // y 230 … 1536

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
  /** "contain" only for landscape material that cannot be cropped to 9:16 */
  fit: 'cover' | 'contain';
  /** for videos: clip length, used to loop short clips */
  mediaDurationMs?: number;
}

/** How the captions look in this film (comes from the style preset, can be tuned by the agent). */
export interface CaptionLook {
  style: CaptionStyle;
  position: CaptionPosition;
  /** words on screen at once (2–3); the font shrinks so a chunk never needs more than 2 lines */
  maxWords: number;
  uppercase: boolean;
  /** colour of not-yet-highlighted words */
  textColor: string;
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
  /** missing in timelines made before presets existed → defaults */
  caption?: CaptionLook;
  preset?: string;
  accentColor: string;
  emphasisWords: string[];
  hookTitle?: string;
  cta: { headline: string; sub: string; shopName: string; startMs: number };
}

/** Remotion requires props to be a plain record. */
export type VideoProps = VideoPropsBase & Record<string, unknown>;
export type TimelineProps = Omit<VideoPropsBase, 'audioSrc' | 'musicSrc'>;
