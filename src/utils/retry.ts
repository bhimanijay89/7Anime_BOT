export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Exponential backoff: base * 2^(attempt-1), capped. `attempt` starts at 1. */
export function computeBackoffMs(attempt: number, baseMs = 60_000, maxMs = 6 * 60 * 60_000): number {
  const n = Math.max(1, Math.floor(attempt));
  return Math.min(maxMs, baseMs * 2 ** (n - 1));
}

export function addJitter(ms: number, ratio = 0.2, rand: () => number = Math.random): number {
  return Math.round(ms * (1 + (rand() * 2 - 1) * ratio));
}

export interface RetryOptions {
  retries?: number;
  baseMs?: number;
  maxMs?: number;
  shouldRetry?: (err: unknown) => boolean;
  onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
}

/** Retries an async operation with exponential backoff + jitter. */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const { retries = 3, baseMs = 1000, maxMs = 30_000, shouldRetry = () => true, onRetry } = opts;
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      attempt++;
      if (attempt > retries || !shouldRetry(err)) throw err;
      const delay = addJitter(computeBackoffMs(attempt, baseMs, maxMs));
      onRetry?.(err, attempt, delay);
      await sleep(delay);
    }
  }
}
