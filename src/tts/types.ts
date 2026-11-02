/** Unified word timestamp format consumed by the Remotion captions (Etap 3). */
export interface WordTimestamp {
  word: string;
  startMs: number;
  endMs: number;
}

/** Contents of output/<produkt>/audio/voice_N.json */
export interface VoiceMeta {
  version: 1;
  provider: string;
  account?: string;
  voice: string;
  text: string;
  durationMs: number;
  /** native = from the TTS engine, whisper = forced alignment, estimated = proportional fallback */
  timestampSource: 'native' | 'whisper' | 'estimated';
  words: WordTimestamp[];
  createdAt: string;
}

export type VoiceConfig = Record<string, unknown>;

export interface SynthesizeResult {
  audioPath: string;
  wordTimestamps: WordTimestamp[];
  meta: VoiceMeta;
  /** providers tried before the one that worked, with the reason they were skipped */
  skipped?: string[];
}

export type TtsFailureKind = 'auth' | 'quota' | 'unavailable' | 'config' | 'transient';

export class TtsError extends Error {
  constructor(public kind: TtsFailureKind, message: string) {
    super(message);
    this.name = 'TtsError';
  }
  /** Only transient errors are worth retrying on the same provider. */
  get retryable() {
    return this.kind === 'transient';
  }
}

export interface ProviderCheck {
  available: boolean;
  reason?: string;
  /** Permanent = no point retrying in this run (missing deps, ToS limitation, bad config). */
  permanent?: boolean;
  quota?: { remainingChars?: number; resetAt?: string };
}

export interface ProviderOutput {
  /** Audio file written by the provider (any format ffmpeg reads). */
  audioFile: string;
  words?: WordTimestamp[];
  voice: string;
  account?: string;
}

export interface TtsProvider {
  id: string;
  check(voiceConfig: VoiceConfig): Promise<ProviderCheck>;
  synthesize(text: string, voiceConfig: VoiceConfig, workDir: string): Promise<ProviderOutput>;
}
