import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { paths } from '../../core/paths.js';
import { EVENT_PREFIX } from '../../core/events.js';
import { publish, resetHistory, serverEvent } from './bus.js';

/** Child processes (pipeline run, publish worker, tests) started from the GUI. */
const TSX = path.join(paths.root, 'node_modules', 'tsx', 'dist', 'cli.mjs');

interface Job {
  kind: 'run' | 'worker' | 'tts-test' | 'agents-test';
  child: ChildProcess;
  args: string[];
  startedAt: number;
  runId: string;
}

let run: Job | null = null;
let worker: Job | null = null;
let lastRunArgs: string[] | null = null;

export function status() {
  return {
    run: run ? { pid: run.child.pid, args: run.args, startedAt: run.startedAt, runId: run.runId } : null,
    worker: worker ? { pid: worker.child.pid, startedAt: worker.startedAt } : null,
    lastRunArgs,
  };
}

function spawnScript(kind: Job['kind'], script: string, args: string[], onLine?: (line: string) => void): Job {
  const runId = new Date().toISOString().replace(/[:.]/g, '-') + (kind === 'run' ? '' : `-${kind}`);
  const child = spawn(process.execPath, [TSX, path.join(paths.root, script), ...args], {
    cwd: paths.root,
    env: { ...process.env, DROPSHIP_EVENTS: '1', DROPSHIP_GUI: '1', DROPSHIP_RUN_ID: runId, FORCE_COLOR: '0', NO_COLOR: '1' },
    windowsHide: true,
  });
  const job: Job = { kind, child, args, startedAt: Date.now(), runId };
  const pump = (stream: NodeJS.ReadableStream, isErr: boolean) => {
    let buf = '';
    stream.setEncoding('utf8');
    stream.on('data', (d: string) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        if (line.startsWith(EVENT_PREFIX)) {
          try {
            publish({ ...JSON.parse(line.slice(EVENT_PREFIX.length)), origin: kind });
          } catch {
            /* ignore malformed */
          }
        } else if (line.trim()) {
          // eslint-disable-next-line no-control-regex
          const clean = line.replace(/\x1b\[[0-9;]*m/g, '');
          onLine?.(clean);
          publish({ t: Date.now(), type: 'proc.line', origin: kind, stream: isErr ? 'stderr' : 'stdout', line: clean });
        }
      }
    });
  };
  pump(child.stdout!, false);
  pump(child.stderr!, true);
  return job;
}

export function startRun(args: string[]): { ok: boolean; error?: string } {
  if (run) return { ok: false, error: 'Przebieg już trwa' };
  resetHistory();
  run = spawnScript('run', 'src/cli/start.ts', ['--no-wait', ...args]);
  lastRunArgs = args;
  serverEvent('gui.run.started', { args, pid: run.child.pid, runId: run.runId });
  const job = run;
  job.child.on('close', (code) => {
    if (run === job) run = null;
    serverEvent('gui.run.exited', { code, stopped: (job as Job & { stopped?: boolean }).stopped ?? false });
  });
  return { ok: true };
}

function killTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
  else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      process.kill(pid, 'SIGTERM');
    }
  }
}

/** STOP: kill the run and every agent/render it spawned. state.json keeps progress for WZNÓW. */
export function stopRun() {
  if (!run) return { ok: false, error: 'Nic nie działa' };
  (run as Job & { stopped?: boolean }).stopped = true;
  killTree(run.child.pid);
  serverEvent('gui.run.stopping', {});
  return { ok: true };
}

export function startWorker(): { ok: boolean; error?: string } {
  if (worker) return { ok: false, error: 'Publikacja już trwa' };
  worker = spawnScript('worker', 'src/cli/publish-worker.ts', ['--no-wait']);
  serverEvent('gui.worker.started', { pid: worker.child.pid });
  const job = worker;
  job.child.on('close', (code) => {
    if (worker === job) worker = null;
    serverEvent('gui.worker.exited', { code });
  });
  return { ok: true };
}

export function isBusy() {
  return { run: !!run, worker: !!worker };
}

/** One-off helper scripts whose output is collected and returned (tts:test, agents:test). */
export function runCollect(kind: 'tts-test' | 'agents-test', script: string): Promise<{ code: number | null; lines: string[] }> {
  return new Promise((resolve) => {
    const lines: string[] = [];
    const job = spawnScript(kind, script, [], (l) => lines.push(l));
    job.child.on('close', (code) => resolve({ code, lines }));
  });
}
