import type { TtsProvider } from '../types.js';
import { TtsError } from '../types.js';

/**
 * "elevenlabs-web": TTS through a signed-in ElevenLabs account session, without an API key.
 *
 * DELIBERATELY INACTIVE. ElevenLabs offers no official, supported way for third-party
 * software to generate speech with a user's login session. The only supported
 * authentication for programmatic TTS is an API key in the `xi-api-key` header
 * (also used for third-party integrations). Generating speech here would mean
 * driving the web app's internal endpoints with a captured browser session (cookies/
 * bearer token), which:
 *  - is not a supported mechanism and may break at any moment,
 *  - is automated access outside the API, which ElevenLabs' terms restrict,
 *  - when combined with rotating several accounts on auth/quota errors, amounts to
 *    circumventing per-account limits.
 *
 * So this provider reports the limitation and steps aside; the selection logic
 * moves on to the next provider in `tts.providers`. If you want ElevenLabs quality,
 * use the official "elevenlabs-api" provider with your own account's key.
 */
export const elevenlabsWeb: TtsProvider = {
  id: 'elevenlabs-web',
  async check() {
    return {
      available: false,
      permanent: true,
      reason:
        'ElevenLabs nie udostępnia wspieranego logowania kontem dla aplikacji zewnętrznych (tylko klucz API). Provider pozostaje nieaktywny. Alternatywa: "elevenlabs-api" z kluczem własnego konta.',
    };
  },
  async synthesize() {
    throw new TtsError('unavailable', 'elevenlabs-web jest nieaktywny (brak wspieranego mechanizmu logowania kontem).');
  },
};
