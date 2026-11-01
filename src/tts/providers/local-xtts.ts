import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../../core/config.js';
import { paths } from '../../core/paths.js';
import { run } from '../../core/media.js';
import { TtsError, type TtsProvider, type VoiceConfig } from '../types.js';

/**
 * Local XTTS-v2 on the GPU (no API key, no paid endpoint).
 * No native word timestamps → the TTS layer runs faster-whisper alignment afterwards.
 * Licence: XTTS-v2 weights are CPML (non-commercial) — see README before enabling.
 */
export const localXtts: TtsProvider = {
  id: 'local-xtts',

  async check(vc: VoiceConfig) {
    const speaker = path.resolve(paths.root, String(vc.speakerWav ?? ''));
    if (!vc.speakerWav || !fs.existsSync(speaker))
      return { available: false, permanent: true, reason: `Brak próbki głosu (tts.voice.local-xtts.speakerWav): ${speaker}` };
    try {
      const r = await run(loadConfig().tts.python, [path.join(paths.python, 'local_xtts.py'), '--check', '--device', String(vc.device ?? 'cuda')], { timeoutMs: 120000 });
      const info = JSON.parse(r.stdout.trim().split(/\r?\n/).pop() || '{}');
      if (!info.ok) return { available: false, permanent: true, reason: info.reason ?? r.stderr.slice(-200) };
      return { available: true, reason: `${info.gpu ?? 'cpu'} ${info.vramMiB ? `${info.vramMiB} MiB` : ''}` };
    } catch (e) {
      return { available: false, permanent: true, reason: `Sprawdzenie local-xtts nie powiodło się: ${(e as Error).message}` };
    }
  },

  async synthesize(text: string, vc: VoiceConfig, workDir: string) {
    const textFile = path.join(workDir, 'text.txt');
    const out = path.join(workDir, 'xtts.wav');
    fs.writeFileSync(textFile, text, 'utf8');
    const r = await run(
      loadConfig().tts.python,
      [path.join(paths.python, 'local_xtts.py'), '--text-file', textFile, '--speaker-wav', path.resolve(paths.root, String(vc.speakerWav)), '--language', String(vc.language ?? 'pl'), '--out', out, '--device', String(vc.device ?? 'cuda')],
      { timeoutMs: 600000 },
    );
    if (r.code === 2 || r.code === 4) throw new TtsError('config', r.stderr.trim().slice(-300));
    if (r.code !== 0) throw new TtsError('transient', `local-xtts: ${r.stderr.trim().slice(-300)}`);
    return { audioFile: out, voice: `xtts-v2:${path.basename(String(vc.speakerWav))}` };
  },
};
