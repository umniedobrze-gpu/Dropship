import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../core/config.js';
import { paths } from '../core/paths.js';
import { initLogFile } from '../core/logger.js';
import { PROVIDERS, checkProvider, synthesize } from '../tts/index.js';

// ~10 s of comparable Polish speech for every provider.
const SAMPLE =
  'Słuchaj, to jest krótki test lektora. Sprawdzamy, jak brzmi polski głos, czy akcent jest naturalny i czy napisy będą idealnie zgrane z mową. Jeśli to słyszysz, provider działa.';

initLogFile('tts-test');
const cfg = loadConfig();
const ids = [...new Set([...cfg.tts.providers, ...Object.keys(PROVIDERS)])];
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.join(paths.output, '_tts-test', stamp);
fs.mkdirSync(outDir, { recursive: true });

const rows: Array<{ provider: string; inConfig: boolean; status: string; seconds?: string; genMs?: number; timestamps?: string; detail: string }> = [];
for (const id of ids) {
  const inConfig = cfg.tts.providers.includes(id);
  const chk = await checkProvider(id);
  if (!chk.available) {
    rows.push({ provider: id, inConfig, status: '✗ NIEDOSTĘPNY', detail: chk.reason ?? '' });
    continue;
  }
  const t0 = Date.now();
  try {
    const r = await synthesize(SAMPLE, { outPath: path.join(outDir, `${id}.mp3`), only: id });
    rows.push({
      provider: id, inConfig, status: '✓ OK', seconds: (r.meta.durationMs / 1000).toFixed(1), genMs: Date.now() - t0,
      timestamps: `${r.meta.timestampSource} (${r.wordTimestamps.length} słów)`, detail: chk.reason ?? '',
    });
  } catch (e) {
    rows.push({ provider: id, inConfig, status: '✗ BŁĄD', genMs: Date.now() - t0, detail: (e as Error).message.split('\n').slice(0, 3).join(' ') });
  }
}

console.log('\n=== RAPORT TTS ===');
console.table(rows.map((r) => ({ provider: r.provider, 'w config': r.inConfig ? 'tak' : 'nie', status: r.status, 'audio [s]': r.seconds ?? '-', 'czas gen. [ms]': r.genMs ?? '-', timestampy: r.timestamps ?? '-' })));
for (const r of rows.filter((r) => r.detail)) console.log(`- ${r.provider}: ${r.detail}`);
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(rows, null, 2));
console.log(`\nPliki: ${outDir}`);
