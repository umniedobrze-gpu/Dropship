import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../../core/config.js';
import { paths } from '../../core/paths.js';
import { run } from '../../core/media.js';
import { TtsError, type TtsProvider, type VoiceConfig, type WordTimestamp } from '../types.js';

/** Free Microsoft Edge "Read Aloud" neural voices via the Python edge-tts package. */
export const edgeTts: TtsProvider = {
  id: 'edge-tts',

  async check() {
    const py = loadConfig().tts.python;
    try {
      const r = await run(py, ['-c', 'import edge_tts; print(getattr(edge_tts, "__version__", "?"))'], { timeoutMs: 20000 });
      if (r.code !== 0) return { available: false, permanent: true, reason: 'Pakiet edge-tts nie jest zainstalowany (pip install edge-tts)' };
      return { available: true, reason: `edge-tts ${r.stdout.trim()}` };
    } catch {
      return { available: false, permanent: true, reason: `Nie znaleziono interpretera Pythona "${py}" (tts.python w config.json)` };
    }
  },

  async synthesize(text: string, vc: VoiceConfig, workDir: string) {
    const voice = String(vc.voice ?? 'pl-PL-MarekNeural');
    const textFile = path.join(workDir, 'text.txt');
    const out = path.join(workDir, 'edge.mp3');
    const meta = path.join(workDir, 'edge.json');
    fs.writeFileSync(textFile, text, 'utf8');
    const r = await run(
      loadConfig().tts.python,
      [path.join(paths.python, 'edge_tts_synth.py'), '--text-file', textFile, '--voice', voice, `--rate=${vc.rate ?? '+0%'}`, `--pitch=${vc.pitch ?? '+0Hz'}`, '--out', out, '--meta', meta],
      { timeoutMs: 180000 },
    );
    if (r.code === 2) throw new TtsError('config', r.stderr.trim());
    if (r.code !== 0) {
      const msg = r.stderr.trim().slice(-400);
      throw new TtsError(/403|401/.test(msg) ? 'auth' : /429/.test(msg) ? 'quota' : 'transient', `edge-tts: ${msg}`);
    }
    if (!fs.existsSync(out) || fs.statSync(out).size < 1000) throw new TtsError('transient', 'edge-tts zwrócił pusty plik audio');
    const words = (JSON.parse(fs.readFileSync(meta, 'utf8')).words ?? []) as WordTimestamp[];
    return { audioFile: out, words: words.length ? words : undefined, voice };
  },
};
