import fs from 'node:fs';
import path from 'node:path';
import { TtsError, type TtsProvider, type VoiceConfig, type WordTimestamp } from '../types.js';

/**
 * Official ElevenLabs API (one key of your own account, ELEVENLABS_API_KEY).
 * Used first automatically when ELEVENLABS_API_KEY is set. Without tts.voice.elevenlabs-api.voiceId
 * the first voice of the account ("My Voices", else premade) is used.
 * No key rotation across accounts: on quota exhaustion the next *provider* is used.
 */
const BASE = 'https://api.elevenlabs.io/v1';
const key = () => process.env.ELEVENLABS_API_KEY?.trim();

export const elevenlabsApi: TtsProvider = {
  id: 'elevenlabs-api',

  async check(vc: VoiceConfig) {
    if (!key()) return { available: false, permanent: true, reason: 'Brak ELEVENLABS_API_KEY w .env' };
    const r = await fetch(`${BASE}/user/subscription`, { headers: { 'xi-api-key': key()! } });
    if (r.status === 401) return { available: false, permanent: true, reason: 'Klucz ElevenLabs odrzucony (401)' };
    if (!r.ok) return { available: false, reason: `ElevenLabs /user/subscription: HTTP ${r.status}` };
    const s = (await r.json()) as { character_count: number; character_limit: number; next_character_count_reset_unix?: number };
    const remaining = s.character_limit - s.character_count;
    return {
      available: remaining > 0,
      reason: remaining > 0 ? undefined : 'Limit znaków konta wyczerpany',
      quota: { remainingChars: remaining, resetAt: s.next_character_count_reset_unix ? new Date(s.next_character_count_reset_unix * 1000).toISOString() : undefined },
    };
  },

  async synthesize(text: string, vc: VoiceConfig, workDir: string) {
    const voiceId = String(vc.voiceId || (await defaultVoice()));
    const r = await fetch(`${BASE}/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': key()!, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text, model_id: vc.modelId ?? 'eleven_multilingual_v2', language_code: 'pl',
        voice_settings: { stability: Number(vc.stability ?? 0.5), similarity_boost: Number(vc.similarity ?? 0.75) },
      }),
    });
    if (r.status === 401 || r.status === 403) throw new TtsError('auth', `ElevenLabs API: HTTP ${r.status}`);
    if (r.status === 429 || r.status === 402) throw new TtsError('quota', `ElevenLabs API: limit (HTTP ${r.status})`);
    if (!r.ok) throw new TtsError(r.status >= 500 ? 'transient' : 'config', `ElevenLabs API: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    const j = (await r.json()) as {
      audio_base64: string;
      alignment?: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };
    };
    const out = path.join(workDir, 'eleven.mp3');
    fs.writeFileSync(out, Buffer.from(j.audio_base64, 'base64'));
    return { audioFile: out, words: j.alignment ? charsToWords(j.alignment) : undefined, voice: voiceId };
  },
};

export interface ElevenVoice { voice_id: string; name: string; category?: string; labels?: Record<string, string> }

/** Voices of the account (own/cloned + premade library voices added to it). */
export async function listElevenVoices(): Promise<ElevenVoice[]> {
  if (!key()) return [];
  const r = await fetch(`${BASE}/voices`, { headers: { 'xi-api-key': key()! } });
  if (!r.ok) throw new TtsError(r.status === 401 ? 'auth' : 'transient', `ElevenLabs /voices: HTTP ${r.status}`);
  return ((await r.json()) as { voices: ElevenVoice[] }).voices ?? [];
}

let cachedDefault: string | null = null;
async function defaultVoice(): Promise<string> {
  if (cachedDefault) return cachedDefault;
  const v = await listElevenVoices();
  const pick = v.find((x) => x.category && x.category !== 'premade') ?? v[0];
  if (!pick) throw new TtsError('config', 'Konto ElevenLabs nie ma żadnego głosu — dodaj głos w Voice Library albo wpisz voiceId w Ustawieniach');
  return (cachedDefault = pick.voice_id);
}

function charsToWords(a: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] }): WordTimestamp[] {
  const words: WordTimestamp[] = [];
  let cur: WordTimestamp | null = null;
  a.characters.forEach((ch, i) => {
    if (/\s/.test(ch)) {
      if (cur) words.push(cur);
      cur = null;
      return;
    }
    const s = Math.round(a.character_start_times_seconds[i] * 1000);
    const e = Math.round(a.character_end_times_seconds[i] * 1000);
    if (!cur) cur = { word: ch, startMs: s, endMs: e };
    else {
      cur.word += ch;
      cur.endMs = e;
    }
  });
  if (cur) words.push(cur);
  return words;
}
