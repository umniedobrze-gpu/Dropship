import './env.js';
import fs from 'node:fs';
import { paths } from './paths.js';
import { ErrorCode, PipelineError } from './errors.js';

export interface Angle { id: string; name: string; hook: string }
export type PlatformId = 'tiktok' | 'facebook' | 'youtube' | 'instagram';

export interface Config {
  language: string;
  shopName: string;
  videosPerProduct: number;
  agents: {
    command: string;
    commandCandidates: string[];
    model: string;
    models?: Partial<Record<'writer' | 'validator' | 'viral' | 'editor' | 'captions', string>>;
    /** Model of each of the writer agents: film n uses writers[(n-1) % length]; empty = models.writer. */
    writers?: string[];
    parallel: number;
    timeoutSec: number;
    useJsonSchema: boolean;
    extraArgs: string[];
  };
  scripts: {
    /** script length in characters (with spaces); default 280–550 */
    minChars?: number;
    maxChars?: number;
    /** max spoken length the writers aim for (s); default 30 */
    maxSeconds?: number;
    /** legacy, unused */
    minWords?: number;
    maxWords?: number;
    maxRewrites: number; angles: Angle[];
    /** Redaktor viralowy: ocenia wszystkie skrypty produktu i przepisuje te z oceną < minScore. */
    viral?: { enabled: boolean; minScore: number };
    /** true: any note of the LLM validator blocks a script after the last attempt (default: only hard checks block). */
    strictValidation?: boolean;
    /** writers pick the voice-over voice for their script (default: on) */
    agentPicksVoice?: boolean;
    /** call to action used in scripts, CTA screen and descriptions */
    cta?: import('./cta.js').CtaConfig;
  };
  paths?: { output?: string; products?: string };
  gui?: { sounds?: boolean; notifications?: boolean };
  tts: {
    providers: string[];
    voice: Record<string, Record<string, unknown>>;
    maxRetries: number;
    retryBaseMs: number;
    alignment: { whisperModel: string; device: string };
    python: string;
  };
  video: {
    width: number; height: number; fps: number; tailMs: number; musicVolume: number; musicDir: string;
    accentColor: string; renderParallel: number;
    /** background music from musicDir (default: off — films without music) */
    music?: boolean;
    /** voice-over tempo the editor starts from (default 1.1) and its upper limit (default 1.2) */
    voiceSpeed?: number;
    voiceSpeedMax?: number;
    /** remove overlaid text (subtitles, watermarks) from product clips before editing (default: on, needs GEMINI_API_KEY) */
    removeText?: boolean;
    /** inpainting: auto (LaMa if installed, else OpenCV) | lama | telea */
    textRemovalBackend?: 'auto' | 'lama' | 'telea';
    /** who finds overlaid text: auto (local EasyOCR when installed, else Gemini) | local | gemini */
    textDetector?: 'auto' | 'local' | 'gemini';
    /** Gemini model that finds overlaid text (default gemini-3.5-flash) */
    textDetectModel?: string; maxRerenders: number; durationToleranceMs: number; captionStyle?: string;
  };
  publish: {
    /** false: stop after render, keep the file, nothing gets queued (GUI "Publikuj filmy po renderze"). */
    autoAfterRender?: boolean;
    platforms: {
      tiktok: { enabled: boolean; auto?: boolean; mode: 'direct' | 'inbox'; privacyLevel: string };
      facebook: { enabled: boolean; auto?: boolean };
      youtube: { enabled: boolean; auto?: boolean; privacyStatus: string; categoryId: string };
      instagram: { enabled: boolean; auto?: boolean; shareToFeed: boolean };
    };
    spacing: { minHours: number; maxHours: number; firstPostDelayMinutes: number };
    maxRetries: number;
    retryBaseMs: number;
    waitForSchedule: boolean;
  };
}

let cached: Config | null = null;

/** Drop the cached config (GUI saves config.json while the server runs). */
export function reloadConfig() {
  cached = null;
}

export function loadConfig(): Config {
  if (cached) return cached;
  if (!fs.existsSync(paths.config)) throw new PipelineError(ErrorCode.CONFIG, 'Brak config.json', false);
  let cfg: Config;
  try {
    cfg = JSON.parse(fs.readFileSync(paths.config, 'utf8').replace(/^﻿/, ''));
  } catch (e) {
    throw new PipelineError(ErrorCode.CONFIG, `config.json nie jest poprawnym JSON-em: ${(e as Error).message}`, false);
  }
  const problems: string[] = [];
  if (!cfg.scripts?.angles?.length) problems.push('scripts.angles jest puste');
  if (!Array.isArray(cfg.tts?.providers) || !cfg.tts.providers.length) problems.push('tts.providers musi być niepustą listą');
  if (cfg.publish?.spacing && cfg.publish.spacing.minHours > cfg.publish.spacing.maxHours) problems.push('publish.spacing.minHours > maxHours');
  if (problems.length) throw new PipelineError(ErrorCode.CONFIG, `Błędy w config.json: ${problems.join('; ')}`, false);
  cached = cfg;
  return cfg;
}
