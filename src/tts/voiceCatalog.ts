import { loadConfig } from '../core/config.js';
import { logger } from '../core/logger.js';
import { geminiKey } from '../agents/gemini-api.js';
import { listElevenVoices } from './providers/elevenlabs-api.js';
import { GEMINI_VOICES } from './providers/gemini-tts.js';
import type { VoiceConfig } from './types.js';

const log = logger('głosy');

/**
 * Voices the script writers can choose from: the voices of the ElevenLabs account when its key
 * is set (that provider reads first), otherwise the Gemini TTS voices. Each writer picks one that
 * fits its script; the voice-over stage then uses it.
 */
export interface CatalogVoice { id: string; name: string; gender: 'męski' | 'żeński' | '?'; desc: string }
export interface VoiceCatalog { provider: 'elevenlabs-api' | 'gemini-tts'; voices: CatalogVoice[] }

let cached: Promise<VoiceCatalog | null> | null = null;

const GEMINI_GENDER: Record<string, CatalogVoice['gender']> = { Puck: 'męski', Fenrir: 'męski', Charon: 'męski', Orus: 'męski', Kore: 'żeński', Zephyr: 'żeński', Leda: 'żeński', Aoede: 'żeński' };

export function voiceCatalog(): Promise<VoiceCatalog | null> {
  if (loadConfig().scripts.agentPicksVoice === false) return Promise.resolve(null);
  cached ??= (async () => {
    if (process.env.ELEVENLABS_API_KEY?.trim()) {
      try {
        const v = await listElevenVoices();
        if (v.length) {
          const voices = v.slice(0, 40).map((x) => {
            const l = x.labels ?? {};
            const g = String(l.gender ?? '').toLowerCase();
            return {
              id: x.voice_id,
              name: x.name,
              gender: (g.startsWith('m') ? 'męski' : g.startsWith('f') ? 'żeński' : '?') as CatalogVoice['gender'],
              desc: [l.age, l.accent, l.description, l.descriptive, l.use_case, x.category].filter(Boolean).join(', '),
            };
          });
          return { provider: 'elevenlabs-api' as const, voices };
        }
      } catch (e) {
        log.warn(`Nie udało się pobrać głosów ElevenLabs (${(e as Error).message}) — autorzy nie wybiorą głosu`);
      }
    }
    if (geminiKey()) return { provider: 'gemini-tts' as const, voices: GEMINI_VOICES.map(([id, label]) => ({ id, name: id, gender: GEMINI_GENDER[id] ?? '?', desc: label.split('—')[1]?.trim() ?? '' })) };
    return null;
  })();
  return cached;
}

/** Instruction for the writers (appended to their prompt). */
export function voiceInstruction(c: VoiceCatalog): string {
  const list = c.voices.map((v) => `- ${v.id} | ${v.name} | ${v.gender}${v.desc ? ` | ${v.desc}` : ''}`).join('\n');
  return `\n\nWYBÓR GŁOSU LEKTORA (na koniec): wybierz z listy jeden głos, który najlepiej pasuje do Twojego skryptu, kąta narracji i grupy docelowej (energia, wiek, ton). Gdy narrator mówi w 1. osobie, formy czasowników muszą zgadzać się z płcią głosu (np. „zamieniłem” = głos męski, „zamieniłam” = głos żeński) — dopasuj tekst albo wybór głosu.
Dostępne głosy (id | nazwa | płeć | opis):
${list}
Dodaj do odpowiedzi JSON pole: "glos": {"id": "id z listy", "powod": "jedno zdanie, dlaczego ten głos"}\n`;
}

export interface ChosenVoice { provider: string; id: string; name: string; gender: string; powod?: string }

export function resolveChoice(c: VoiceCatalog | null, raw: unknown): ChosenVoice | undefined {
  if (!c || !raw || typeof raw !== 'object') return undefined;
  const r = raw as { id?: string; powod?: string };
  const v = c.voices.find((x) => x.id === String(r.id ?? '').trim()) ?? c.voices.find((x) => x.name.toLowerCase() === String(r.id ?? '').trim().toLowerCase());
  return v ? { provider: c.provider, id: v.id, name: v.name, gender: v.gender, powod: typeof r.powod === 'string' ? r.powod.slice(0, 200) : undefined } : undefined;
}

/** Per-provider voice override for the TTS layer. */
export function voiceOverride(v?: ChosenVoice): Record<string, VoiceConfig> | undefined {
  if (!v) return undefined;
  return v.provider === 'elevenlabs-api' ? { 'elevenlabs-api': { voiceId: v.id } } : { 'gemini-tts': { voice: v.id } };
}
