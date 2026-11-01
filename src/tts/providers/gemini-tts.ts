import fs from 'node:fs';
import path from 'node:path';
import { geminiKey } from '../../agents/gemini-api.js';
import { TtsError, type TtsProvider, type VoiceConfig } from '../types.js';

/**
 * Gemini TTS (official Gemini API, GEMINI_API_KEY in .env). Natural, expressive Polish;
 * the speaking style is a short director's note in front of the text. No word timestamps:
 * the common TTS layer aligns them (faster-whisper) or estimates them from pauses.
 */
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_STYLE = 'an energetic, warm and natural Polish TikTok creator recommending something to friends, smiling, lively but clear pace';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Raw 16-bit PCM → WAV (ffmpeg then converts it to mp3). */
function pcmToWav(pcm: Buffer, rate: number, channels = 1): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export const geminiTts: TtsProvider = {
  id: 'gemini-tts',

  async check() {
    if (!geminiKey()) return { available: false, permanent: true, reason: 'Brak GEMINI_API_KEY w .env' };
    return { available: true };
  },

  async synthesize(text: string, vc: VoiceConfig, workDir: string) {
    const model = String(vc.model || 'gemini-3.8-flash-tts');
    const voice = String(vc.voice || 'Puck');
    const style = String(vc.style || DEFAULT_STYLE);
    // The instruction is in English on purpose: the model then reads only the Polish text after the colon.
    const prompt = `Read the following Polish text aloud as ${style}. Read only the text after the colon, word for word, in Polish:\n${text}`;
    const body = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
    });

    for (let attempt = 0; ; attempt++) {
      const r = await fetch(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': geminiKey(), 'Content-Type': 'application/json' },
        body,
      });
      if (r.status === 429) {
        const t = await r.text();
        const m = t.match(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/) ?? t.match(/retry in (\d+(?:\.\d+)?)s/i);
        const wait = m ? Math.ceil(parseFloat(m[1]) * 1000) : 20000;
        if (attempt < 3 && wait <= 70000 && !/per day|PerDay/i.test(t)) {
          await sleep(wait + 1000);
          continue;
        }
        throw new TtsError('quota', `Gemini TTS: limit darmowego API wyczerpany (${model})`);
      }
      if (r.status === 400 && /API key not valid/i.test(await r.clone().text())) throw new TtsError('auth', 'Gemini TTS: klucz GEMINI_API_KEY odrzucony');
      if (r.status === 401 || r.status === 403) throw new TtsError('auth', `Gemini TTS: HTTP ${r.status}`);
      if (!r.ok) throw new TtsError(r.status >= 500 ? 'transient' : 'config', `Gemini TTS: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);

      const j = (await r.json()) as { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { mimeType: string; data: string } }> } }> };
      const part = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
      if (!part) throw new TtsError('transient', 'Gemini TTS: brak audio w odpowiedzi');
      const raw = Buffer.from(part.data, 'base64');
      const out = path.join(workDir, 'gemini.wav');
      if (/wav/i.test(part.mimeType)) fs.writeFileSync(out, raw);
      else {
        const rate = Number(part.mimeType.match(/rate=(\d+)/i)?.[1] ?? 24000);
        fs.writeFileSync(out, pcmToWav(raw, rate));
      }
      return { audioFile: out, voice: `${model}:${voice}` };
    }
  },
};

/** Prebuilt Gemini TTS voices (multilingual; all speak Polish). */
export const GEMINI_VOICES: Array<[string, string]> = [
  ['Puck', 'Puck — męski, pogodny'],
  ['Fenrir', 'Fenrir — męski, energiczny'],
  ['Charon', 'Charon — męski, informacyjny'],
  ['Orus', 'Orus — męski, stanowczy'],
  ['Kore', 'Kore — żeński, stanowczy'],
  ['Zephyr', 'Zephyr — żeński, jasny'],
  ['Leda', 'Leda — żeński, młodzieńczy'],
  ['Aoede', 'Aoede — żeński, swobodny'],
];
