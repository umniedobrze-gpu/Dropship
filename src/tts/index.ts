import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig } from '../core/config.js';
import { paths } from '../core/paths.js';
import { logger } from '../core/logger.js';
import { ErrorCode, PipelineError } from '../core/errors.js';
import { moveNoOverwrite, tmpPathFor, writeFileAtomic } from '../core/fsutil.js';
import { probe, toMp3 } from '../core/media.js';
import { withRetry } from '../core/retry.js';
import { elevenlabsWeb } from './providers/elevenlabs-web.js';
import { elevenlabsApi } from './providers/elevenlabs-api.js';
import { edgeTts } from './providers/edge-tts.js';
import { localXtts } from './providers/local-xtts.js';
import { estimate, mapToScript, whisperAlign } from './align.js';
import { recordUsage } from './usage.js';
import { TtsError, type ProviderCheck, type SynthesizeResult, type TtsProvider, type VoiceConfig, type VoiceMeta } from './types.js';

export * from './types.js';

const log = logger('tts');

export const PROVIDERS: Record<string, TtsProvider> = {
  [elevenlabsWeb.id]: elevenlabsWeb,
  [elevenlabsApi.id]: elevenlabsApi,
  [edgeTts.id]: edgeTts,
  [localXtts.id]: localXtts,
};

// Per-run memory: availability checks and providers knocked out by auth/config/quota errors.
const checks = new Map<string, Promise<ProviderCheck>>();
const disabled = new Map<string, string>();

export function voiceConfigFor(id: string, override?: VoiceConfig): VoiceConfig {
  return { ...(loadConfig().tts.voice[id] ?? {}), ...(override ?? {}) };
}

export function checkProvider(id: string, vc?: VoiceConfig): Promise<ProviderCheck> {
  const p = PROVIDERS[id];
  if (!p) return Promise.resolve({ available: false, permanent: true, reason: `Nieznany provider "${id}"` });
  if (!checks.has(id)) checks.set(id, p.check(voiceConfigFor(id, vc)).catch((e) => ({ available: false, reason: String(e?.message ?? e) })));
  return checks.get(id)!;
}

export interface SynthesizeOptions {
  /** Final mp3 path; voice JSON goes next to it with .json. Existing files are never overwritten. */
  outPath: string;
  /** Restrict to a single provider (used by tts:test). */
  only?: string;
  voiceConfig?: VoiceConfig;
}

/**
 * Common TTS interface: synthesize(text, voiceConfig) → { audioPath, wordTimestamps }.
 * Tries providers in the order of config.tts.providers; recoverable failures fall through
 * to the next provider, transient ones are retried with bounded backoff.
 */
export async function synthesize(text: string, opts: SynthesizeOptions): Promise<SynthesizeResult> {
  const cfg = loadConfig().tts;
  // With an ElevenLabs API key in .env the official API goes first (best Polish voice), the rest stay as fallback.
  const order = opts.only ? [opts.only] : process.env.ELEVENLABS_API_KEY?.trim() ? ['elevenlabs-api', ...cfg.providers.filter((p) => p !== 'elevenlabs-api' && p !== 'elevenlabs-web')] : cfg.providers;
  const jsonPath = opts.outPath.replace(/\.mp3$/i, '.json');
  if (fs.existsSync(opts.outPath) || fs.existsSync(jsonPath)) throw new PipelineError(ErrorCode.TTS_FAILED, `Wynik już istnieje: ${opts.outPath}`, false);

  const failures: string[] = [];
  for (const id of order) {
    if (disabled.has(id)) {
      failures.push(`${id}: ${disabled.get(id)}`);
      continue;
    }
    const chk = await checkProvider(id, opts.voiceConfig);
    if (!chk.available) {
      log.warn(`Provider ${id} niedostępny: ${chk.reason}`);
      if (chk.permanent) disabled.set(id, chk.reason ?? 'niedostępny');
      failures.push(`${id}: ${chk.reason}`);
      continue;
    }
    if (chk.quota?.remainingChars !== undefined && chk.quota.remainingChars < text.length) {
      const why = `za mały limit znaków (${chk.quota.remainingChars} < ${text.length})`;
      log.warn(`Provider ${id}: ${why}`);
      failures.push(`${id}: ${why}`);
      continue;
    }

    const vc = voiceConfigFor(id, opts.voiceConfig);
    const workDir = path.join(paths.cache, 'tts', `${id}-${crypto.randomBytes(5).toString('hex')}`);
    fs.mkdirSync(workDir, { recursive: true });
    try {
      const out = await withRetry(() => PROVIDERS[id].synthesize(text, vc, workDir), {
        retries: cfg.maxRetries,
        baseMs: cfg.retryBaseMs,
        onRetry: (e, n, wait) => log.warn(`${id}: próba ${n}/${cfg.maxRetries} za ${wait} ms (${(e as Error).message})`),
      });

      // Unified output: mp3 + JSON with word timestamps.
      let audio = out.audioFile;
      if (!/\.mp3$/i.test(audio)) {
        const mp3 = path.join(workDir, 'final.mp3');
        await toMp3(audio, mp3);
        audio = mp3;
      }
      const durationMs = (await probe(audio)).durationMs;
      if (durationMs < 1000) throw new TtsError('transient', `Audio za krótkie (${durationMs} ms)`);

      let source: VoiceMeta['timestampSource'] = 'native';
      let words = out.words?.length ? mapToScript(text, out.words, durationMs) : null;
      if (!words) {
        const aligned = await whisperAlign(audio, text, workDir);
        if (aligned?.length) {
          words = mapToScript(text, aligned, durationMs);
          source = 'whisper';
        } else {
          words = estimate(text, durationMs);
          source = 'estimated';
          log.warn(`${id}: brak timestampów silnika i brak faster-whisper — szacuję proporcjonalnie (napisy mogą lekko odjeżdżać)`);
        }
      }

      const meta: VoiceMeta = {
        version: 1, provider: id, account: out.account, voice: out.voice, text, durationMs,
        timestampSource: source, words, createdAt: new Date().toISOString(),
      };
      const tmpAudio = tmpPathFor(opts.outPath);
      fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });
      fs.copyFileSync(audio, tmpAudio);
      moveNoOverwrite(tmpAudio, opts.outPath);
      writeFileAtomic(jsonPath, JSON.stringify(meta, null, 2));
      await recordUsage(out.account ? `${id}:${out.account}` : id, { ok: true, characters: text.length, audioMs: durationMs });
      log.ok(`${path.basename(opts.outPath)} ← ${id} (${(durationMs / 1000).toFixed(1)} s, timestampy: ${source})`);
      return { audioPath: opts.outPath, wordTimestamps: words, meta };
    } catch (e) {
      const err = e instanceof TtsError ? e : new TtsError('transient', (e as Error).message);
      await recordUsage(id, { ok: false, characters: text.length, error: `${err.kind}: ${err.message}` });
      if (err.kind === 'auth' || err.kind === 'config' || err.kind === 'quota' || err.kind === 'unavailable') disabled.set(id, `${err.kind}: ${err.message}`);
      log.warn(`Provider ${id} zawiódł (${err.kind}): ${err.message} → następny provider`);
      failures.push(`${id}: ${err.kind}: ${err.message}`);
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
  throw new PipelineError(ErrorCode.TTS_ALL_FAILED, `Żaden provider TTS nie zadziałał:\n  ${failures.join('\n  ')}`);
}
