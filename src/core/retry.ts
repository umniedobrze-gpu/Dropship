import { PipelineError } from './errors.js';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Bounded retry with exponential backoff + jitter. Non-retryable PipelineErrors fail fast. */
export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: { retries: number; baseMs: number; onRetry?: (err: unknown, attempt: number, waitMs: number) => void },
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= opts.retries; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      lastErr = e;
      if ((e instanceof PipelineError && !e.retryable) || (e as { retryable?: boolean } | null)?.retryable === false) throw e;
      if (attempt === opts.retries) break;
      const wait = Math.round(opts.baseMs * 2 ** attempt * (0.8 + Math.random() * 0.4));
      opts.onRetry?.(e, attempt + 1, wait);
      await sleep(wait);
    }
  }
  throw lastErr;
}

/** Run tasks with a concurrency cap; returns settled results in input order. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = { status: 'fulfilled', value: await fn(items[i], i) };
      } catch (reason) {
        results[i] = { status: 'rejected', reason };
      }
    }
  });
  await Promise.all(workers);
  return results;
}
