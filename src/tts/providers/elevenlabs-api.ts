import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../../core/config.js';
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

  async check() {
    const d = await elevenDiagnose();
    if (!d.keyPresent) return { available: false, permanent: true, reason: 'Brak ELEVENLABS_API_KEY w .env' };
    if (!d.keyValid) return { available: false, permanent: true, reason: d.message };
    if (d.remainingChars !== undefined && d.remainingChars <= 0) return { available: false, reason: 'Limit znaków konta wyczerpany' };
    return { available: true, quota: d.remainingChars !== undefined ? { remainingChars: d.remainingChars, resetAt: d.resetAt } : undefined };
  },

  synthesize(text: string, vc: VoiceConfig, workDir: string) {
    return synthesizeWith(text, vc, workDir, false);
  },
};

async function synthesizeWith(text: string, vc: VoiceConfig, workDir: string, retriedDefault: boolean): Promise<{ audioFile: string; words?: WordTimestamp[]; voice: string }> {
  {
    const voiceId = String(vc.voiceId || (await defaultVoice()));
    const r = await fetch(`${BASE}/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': key()!, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text, model_id: vc.modelId ?? 'eleven_multilingual_v2', language_code: 'pl',
        voice_settings: { stability: Number(vc.stability ?? 0.5), similarity_boost: Number(vc.similarity ?? 0.75) },
      }),
    });
    if (!r.ok) {
      const t = (await r.text()).slice(0, 300);
      // The writer picked a voice this plan/key may not use (e.g. Voice Library voice on a free plan) → default voice.
      if (vc.voiceId && !retriedDefault && /voice|library|subscription|tier|not found|paid/i.test(t) && r.status !== 429) {
        const fallback = String(loadConfig().tts.voice['elevenlabs-api']?.voiceId || (await defaultVoice()));
        if (fallback && fallback !== voiceId) return synthesizeWith(text, { ...vc, voiceId: fallback }, workDir, true);
      }
      if (r.status === 401 || r.status === 403) throw new TtsError('auth', `ElevenLabs odmawia (HTTP ${r.status}): ${t}`);
      if (r.status === 429 || r.status === 402) throw new TtsError('quota', `ElevenLabs: limit (HTTP ${r.status}): ${t}`);
      throw new TtsError(r.status >= 500 ? 'transient' : 'config', `ElevenLabs API: HTTP ${r.status} ${t}`);
    }
    const j = (await r.json()) as {
      audio_base64: string;
      alignment?: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };
    };
    const out = path.join(workDir, 'eleven.mp3');
    fs.writeFileSync(out, Buffer.from(j.audio_base64, 'base64'));
    return { audioFile: out, words: j.alignment ? charsToWords(j.alignment) : undefined, voice: voiceId };
  }
}

export interface ElevenDiagnosis {
  keyPresent: boolean;
  keyTail?: string;
  keyValid: boolean;
  canReadUser: boolean;
  canReadVoices: boolean;
  voices?: number;
  remainingChars?: number;
  resetAt?: string;
  tier?: string;
  message: string;
}

/**
 * What exactly works with this key. Restricted ElevenLabs keys (the default for new keys) may lack
 * "User: read" — that is fine for speech, so a 401 "missing_permissions" is not treated as a bad key.
 */
export async function elevenDiagnose(): Promise<ElevenDiagnosis> {
  const k = key();
  if (!k) return { keyPresent: false, keyValid: false, canReadUser: false, canReadVoices: false, message: 'Brak ELEVENLABS_API_KEY (Ustawienia → Klucze w .env)' };
  const base: ElevenDiagnosis = { keyPresent: true, keyTail: k.slice(-4), keyValid: true, canReadUser: false, canReadVoices: false, message: '' };
  const missingPerm = (t: string) => /missing_permissions|missing the permission|permission/i.test(t);
  try {
    const r = await fetch(`${BASE}/user/subscription`, { headers: { 'xi-api-key': k } });
    const t = await r.text();
    if (r.ok) {
      const s = JSON.parse(t) as { character_count: number; character_limit: number; next_character_count_reset_unix?: number; tier?: string };
      Object.assign(base, { canReadUser: true, remainingChars: s.character_limit - s.character_count, tier: s.tier, resetAt: s.next_character_count_reset_unix ? new Date(s.next_character_count_reset_unix * 1000).toISOString() : undefined });
    } else if ((r.status === 401 || r.status === 403) && !missingPerm(t)) {
      return { ...base, keyValid: false, message: `ElevenLabs odrzuca klucz (HTTP ${r.status}): ${t.slice(0, 160)}` };
    }
    const v = await fetch(`${BASE}/voices`, { headers: { 'xi-api-key': k } });
    const vt = await v.text();
    if (v.ok) Object.assign(base, { canReadVoices: true, voices: (JSON.parse(vt).voices ?? []).length });
    else if ((v.status === 401 || v.status === 403) && !missingPerm(vt)) return { ...base, keyValid: false, message: `ElevenLabs odrzuca klucz (HTTP ${v.status}): ${vt.slice(0, 160)}` };
  } catch (e) {
    return { ...base, keyValid: false, message: `Brak połączenia z ElevenLabs: ${(e as Error).message}` };
  }
  const notes = [
    base.canReadUser ? `plan: ${base.tier ?? '?'}, zostało ${base.remainingChars} znaków` : 'klucz bez uprawnienia „User: read” (limit znaków nieznany — nie przeszkadza)',
    base.canReadVoices ? `${base.voices} głosów na koncie` : 'klucz bez uprawnienia „Voices: read” — autorzy nie zobaczą listy głosów; włącz je przy kluczu',
  ];
  return { ...base, message: `Klucz działa (…${base.keyTail}). ${notes.join('; ')}.` };
}

export interface ElevenVoice { voice_id: string; name: string; category?: string; labels?: Record<string, string> }

/** Voices of the account (own/cloned + premade library voices added to it). */
export async function listElevenVoices(): Promise<ElevenVoice[]> {
  if (!key()) return [];
  const r = await fetch(`${BASE}/voices`, { headers: { 'xi-api-key': key()! } });
  if (!r.ok) throw new TtsError(r.status === 401 ? 'auth' : 'transient', `ElevenLabs /voices: HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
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
