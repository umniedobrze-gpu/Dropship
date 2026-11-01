import fs from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { paths } from '../../core/paths.js';

/** In-memory event history of the current/last run + SSE fan-out to browsers. */
export interface BusEvent {
  t: number;
  type: string;
  [k: string]: unknown;
}

const MAX_EVENTS = 20000;
let history: BusEvent[] = [];
const clients = new Set<ServerResponse>();

export function publish(ev: BusEvent) {
  history.push(ev);
  if (history.length > MAX_EVENTS) history = history.slice(-MAX_EVENTS / 2);
  const data = `data: ${JSON.stringify(ev)}\n\n`;
  for (const c of clients) c.write(data);
}

export function serverEvent(type: string, data: Record<string, unknown> = {}) {
  publish({ t: Date.now(), type, ...data });
}

export function resetHistory() {
  history = [];
}

export function addClient(res: ServerResponse) {
  clients.add(res);
  res.on('close', () => clients.delete(res));
}

export function snapshot(): BusEvent[] {
  return history;
}

/** On server start: replay the most recent run so the dashboard is not empty. */
export function loadLastRun(): string | null {
  const dir = path.join(paths.logs, 'events');
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();
  const last = files.pop();
  if (!last) return null;
  history = readEvents(path.join(dir, last));
  return last.replace(/\.jsonl$/, '');
}

export function readEvents(file: string): BusEvent[] {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l) as BusEvent;
      } catch {
        return null;
      }
    })
    .filter((e): e is BusEvent => e !== null);
}

export function listRuns(): Array<{ id: string; size: number; mtime: number }> {
  const dir = path.join(paths.logs, 'events');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { id: f.replace(/\.jsonl$/, ''), size: st.size, mtime: st.mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
}
