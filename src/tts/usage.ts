import path from 'node:path';
import { paths } from '../core/paths.js';
import { readJson, writeJsonAtomic } from '../core/fsutil.js';

interface UsageEntry {
  requests: number;
  ok: number;
  failed: number;
  characters: number;
  audioMs: number;
  lastUsed?: string;
  lastError?: string;
}

const file = () => path.join(paths.logs, 'tts-usage.json');
let chain = Promise.resolve();

/** Local per-provider/per-account stats in logs/tts-usage.json (never contains secrets). */
export function recordUsage(key: string, patch: { ok: boolean; characters: number; audioMs?: number; error?: string }) {
  chain = chain.then(() => {
    const all = readJson<Record<string, UsageEntry>>(file(), {});
    const e = (all[key] ??= { requests: 0, ok: 0, failed: 0, characters: 0, audioMs: 0 });
    e.requests++;
    if (patch.ok) {
      e.ok++;
      e.characters += patch.characters;
      e.audioMs += patch.audioMs ?? 0;
    } else {
      e.failed++;
      e.lastError = patch.error?.slice(0, 300);
    }
    e.lastUsed = new Date().toISOString();
    writeJsonAtomic(file(), all);
  });
  return chain;
}
