import fs from 'node:fs';
import path from 'node:path';
import { paths } from './paths.js';

/**
 * Structured pipeline events. Always appended to logs/events/<run>.jsonl;
 * when DROPSHIP_EVENTS=1 (process started by the GUI) also written to stdout
 * as `\x1eEVT{json}` lines, which the GUI server parses and forwards over SSE.
 */
export interface PipelineEvent {
  t: number;
  type: string;
  [k: string]: unknown;
}

const RUN_ID = process.env.DROPSHIP_RUN_ID || new Date().toISOString().replace(/[:.]/g, '-');
export const EVENT_PREFIX = '\x1eEVT';
let file: string | null = null;

export function runId() {
  return RUN_ID;
}

export function emit(type: string, data: Record<string, unknown> = {}) {
  const ev: PipelineEvent = { t: Date.now(), type, ...data };
  const line = JSON.stringify(ev);
  if (process.env.DROPSHIP_EVENTS === '1') process.stdout.write(EVENT_PREFIX + line + '\n');
  try {
    if (!file) {
      const dir = path.join(paths.logs, 'events');
      fs.mkdirSync(dir, { recursive: true });
      file = path.join(dir, `${RUN_ID}.jsonl`);
    }
    fs.appendFileSync(file, line + '\n');
  } catch {
    /* events are best effort */
  }
}
