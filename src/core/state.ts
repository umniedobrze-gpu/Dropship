import fs from 'node:fs';
import { paths } from './paths.js';
import { readJson, writeJsonAtomic } from './fsutil.js';
import type { PlatformId } from './config.js';

export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export interface StepState {
  status: StepStatus;
  attempts: number;
  path?: string;
  error?: { code: string; message: string };
  updatedAt?: string;
  [k: string]: unknown;
}

export interface PublishState extends StepState {
  scheduledAt?: string;
  postId?: string;
  url?: string;
  caption?: string;
  /** Enqueued from a GUI live run: the worker waits until the user confirms in the GUI. */
  requiresConfirm?: boolean;
  confirmedAt?: string;
}

export interface VideoState {
  angle: string;
  script: StepState;
  voice: StepState;
  video: StepState;
  /** GUI approval flow (--approve without a terminal): pending → approved/rejected */
  approval?: 'pending' | 'approved' | 'rejected';
  /** Rendered but intentionally not queued (publish.autoAfterRender = false or a platform set to manual). */
  unpublished?: { reason: string; at: string };
  publish: Partial<Record<PlatformId, PublishState>>;
}

export interface State {
  version: 1;
  products: Record<string, { videos: Record<string, VideoState> }>;
}

export const blankStep = (): StepState => ({ status: 'pending', attempts: 0 });

const LOCK = () => paths.state + '.lock';
const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Cross-process lock (pipeline, publish worker and GUI server all write state.json). */
function withFileLock<T>(fn: () => T): T {
  let fd: number | null = null;
  for (let i = 0; i < 400 && fd === null; i++) {
    try {
      fd = fs.openSync(LOCK(), 'wx');
    } catch {
      try {
        if (Date.now() - fs.statSync(LOCK()).mtimeMs > 10_000) fs.rmSync(LOCK(), { force: true }); // stale lock after a crash
      } catch {
        /* lock vanished meanwhile */
      }
      sleepSync(25);
    }
  }
  if (fd === null) throw new Error('Nie udało się zablokować state.json (inny proces trzyma blokadę)');
  try {
    return fn();
  } finally {
    fs.closeSync(fd);
    fs.rmSync(LOCK(), { force: true });
  }
}

/**
 * Persistent pipeline state. Every mutation re-reads the file under a lock, applies
 * the change and writes atomically, so a crash at any point resumes from the last
 * finished step and concurrent processes never overwrite each other's changes.
 */
class StateStore {
  private data: State;
  private chain: Promise<void> = Promise.resolve();

  constructor() {
    this.data = this.read();
  }

  private read(): State {
    try {
      return readJson<State>(paths.state, { version: 1, products: {} });
    } catch {
      return { version: 1, products: {} };
    }
  }

  /** Fresh snapshot from disk (other processes may have changed it). */
  get(): State {
    this.data = this.read();
    return this.data;
  }

  video(product: string, n: number, angle = ''): VideoState {
    const p = (this.data.products[product] ??= { videos: {} });
    return (p.videos[String(n)] ??= { angle, script: blankStep(), voice: blankStep(), video: blankStep(), publish: {} });
  }

  update(fn: (s: State) => void): Promise<void> {
    this.chain = this.chain.then(() =>
      withFileLock(() => {
        this.data = this.read();
        fn(this.data);
        writeJsonAtomic(paths.state, this.data);
      }),
    );
    return this.chain;
  }

  /** Convenience: patch one step of one video. */
  step(product: string, n: number, step: 'script' | 'voice' | 'video', patch: Partial<StepState>) {
    return this.update(() => {
      const v = this.video(product, n);
      v[step] = { ...v[step], ...patch, updatedAt: new Date().toISOString() };
    });
  }

  patchVideo(product: string, n: number, patch: Partial<Omit<VideoState, 'publish' | 'script' | 'voice' | 'video'>>) {
    return this.update(() => Object.assign(this.video(product, n), patch));
  }

  publish(product: string, n: number, platform: PlatformId, patch: Partial<PublishState>) {
    return this.update(() => {
      const v = this.video(product, n);
      v.publish[platform] = { ...(v.publish[platform] ?? blankStep()), ...patch, updatedAt: new Date().toISOString() };
    });
  }

  /** --retry-failed: give failed steps another chance. */
  resetFailed() {
    return this.update((s) => {
      for (const p of Object.values(s.products))
        for (const v of Object.values(p.videos)) {
          for (const k of ['script', 'voice', 'video'] as const) if (v[k].status === 'failed') v[k] = { ...v[k], status: 'pending', error: undefined };
          for (const ps of Object.values(v.publish)) if (ps && ps.status === 'failed') Object.assign(ps, { status: 'pending', error: undefined });
        }
    });
  }

  /** --redo: reset one video from a stage onward (outputs are archived by the caller). */
  resetFrom(product: string, n: number, from: 'script' | 'voice' | 'video') {
    const order = ['script', 'voice', 'video'] as const;
    return this.update(() => {
      const v = this.video(product, n);
      for (const k of order.slice(order.indexOf(from))) v[k] = { ...blankStep(), attempts: 0 };
      for (const [pl, ps] of Object.entries(v.publish)) if (ps && ps.status !== 'done') delete v.publish[pl as PlatformId];
      delete v.unpublished;
      delete v.approval;
    });
  }

  /** Steps left "running" by a crash are reset to pending on startup. */
  recoverInterrupted() {
    return this.update((s) => {
      for (const p of Object.values(s.products))
        for (const v of Object.values(p.videos)) {
          for (const k of ['script', 'voice', 'video'] as const) if (v[k].status === 'running') v[k].status = 'pending';
          for (const ps of Object.values(v.publish)) if (ps && ps.status === 'running') ps.status = 'pending';
        }
    });
  }
}

export const state = new StateStore();
