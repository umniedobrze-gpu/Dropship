import fs from 'node:fs';
import { paths } from '../core/paths.js';
import { state } from '../core/state.js';
import { logger } from '../core/logger.js';
import { emit } from '../core/events.js';
import { errInfo } from '../core/errors.js';
import type { Product } from '../core/product.js';
import { synthesize, providerOrder } from '../tts/index.js';
import { readScript } from './scripts.js';
import { voiceOverride } from '../tts/voiceCatalog.js';

const log = logger('etap2:voiceover');

export const voicePath = (p: string, n: number) => paths.out(p, 'audio', `voice_${n}.mp3`);
export const voiceMetaPath = (p: string, n: number) => paths.out(p, 'audio', `voice_${n}.json`);

/** Sequential on purpose: free TTS endpoints and a single GPU do not like parallel load. */
export async function runVoiceStage(product: Product, nums: number[]): Promise<number[]> {
  // Say up front which voice engine reads and why ElevenLabs is (not) used.
  const order = providerOrder();
  const elevenKey = !!process.env.ELEVENLABS_API_KEY?.trim();
  const why = elevenKey ? '' : 'ElevenLabs nieaktywny: brak ELEVENLABS_API_KEY w .env (Ustawienia → Klucze w .env)';
  log.info(`Kolejność głosów: ${order.filter((p) => p !== 'elevenlabs-web').join(' → ')}${why ? ` — ${why}` : ''}`);
  emit('voice.engine', { product: product.id, order: order.filter((p) => p !== 'elevenlabs-web'), elevenKey, reason: why });
  for (const n of nums) {
    const v = state.video(product.id, n);
    const mp3 = voicePath(product.id, n);
    const json = voiceMetaPath(product.id, n);
    if (v.voice.status === 'done' && fs.existsSync(mp3) && fs.existsSync(json)) continue;

    // Half-finished output from a crash: keep it aside instead of overwriting.
    for (const f of [mp3, json])
      if (fs.existsSync(f)) {
        const aside = f.replace(/(\.\w+)$/, `.incomplete-${Date.now()}$1`);
        fs.renameSync(f, aside);
        log.warn(`Odkładam niedokończony plik: ${aside}`);
      }

    try {
      await state.step(product.id, n, 'voice', { status: 'running', attempts: v.voice.attempts + 1 });
      const script = readScript(product.id, n);
      emit('voice.start', { product: product.id, video: n });
      const r = await synthesize(script.tekst, { outPath: mp3, voiceByProvider: voiceOverride(script.glos) });
      if (script.glos) log.info(`Film ${n}: głos wybrany przez autora — ${script.glos.name} (${script.glos.gender})${script.glos.powod ? `: ${script.glos.powod}` : ''}`);
      emit('voice.done', { product: product.id, video: n, skipped: (r.skipped ?? []).filter((x) => !x.startsWith('elevenlabs-web')), provider: r.meta.provider, voice: script.glos && r.meta.provider === script.glos.provider ? script.glos.name : r.meta.voice, durationMs: r.meta.durationMs, timestampSource: r.meta.timestampSource });
      await state.step(product.id, n, 'voice', { status: 'done', path: mp3, provider: r.meta.provider, durationMs: r.meta.durationMs, error: undefined });
    } catch (e) {
      const info = errInfo(e);
      emit('voice.error', { product: product.id, video: n, error: info.message });
      log.error(`Voiceover ${n}: ${info.code} ${info.message}`);
      await state.step(product.id, n, 'voice', { status: 'failed', error: info });
    }
  }
  return nums.filter((n) => state.video(product.id, n).voice.status === 'done');
}
