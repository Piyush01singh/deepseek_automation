import PQueue from 'p-queue';

export interface JitterOptions {
  minMs: number;
  maxMs: number;
  enabled: boolean;
}

export function jitterDelay(options: JitterOptions, random: () => number = Math.random): number {
  if (!options.enabled) return 0;
  const span = Math.max(options.maxMs - options.minMs, 0);
  return Math.round(options.minMs + random() * span);
}

export async function sleep(ms: number): Promise<void> {
  if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RetryOptions {
  maxRetries: number;
  baseDelayMs: number;
  jitter: JitterOptions;
  onRetry?: (attempt: number, error: unknown, delayMs: number) => void;
}

export interface RetryableErrorInfo {
  retryable: boolean;
  retryAfterMs: number | null;
}

export type RetryClassifier = (error: unknown, attempt: number) => RetryableErrorInfo;

export function defaultRetryClassifier(error: unknown): RetryableErrorInfo {
  const status = (error as { status?: number }).status;
  const retryAfterRaw = (error as { retryAfterMs?: number | null }).retryAfterMs;
  const text = String((error as { message?: string }).message ?? '');
  const busy = /server busy|messages too frequent|rate limit|too many requests/i.test(text);
  if (status === 503 || status === 429 || busy) {
    return { retryable: true, retryAfterMs: retryAfterRaw ?? null };
  }
  return { retryable: false, retryAfterMs: null };
}

export async function withRetries<T>(
  task: () => Promise<T>,
  options: RetryOptions,
  classifier: RetryClassifier = defaultRetryClassifier,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= options.maxRetries; attempt++) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      if (attempt === options.maxRetries) break;
      const info = classifier(error, attempt);
      if (!info.retryable) break;
      const backoff = options.baseDelayMs * 2 ** attempt;
      const delay = info.retryAfterMs ?? backoff;
      options.onRetry?.(attempt + 1, error, delay);
      await sleep(delay);
      await sleep(jitterDelay(options.jitter));
    }
  }
  throw lastError;
}

export class PerAccountQueue {
  private queues = new Map<string, PQueue>();
  private readonly jitter: JitterOptions;

  constructor(jitter: JitterOptions) {
    this.jitter = jitter;
  }

  private queueFor(accountKey: string): PQueue {
    const existing = this.queues.get(accountKey);
    if (existing) return existing;
    const queue = new PQueue({ concurrency: 1 });
    this.queues.set(accountKey, queue);
    return queue;
  }

  async enqueue<T>(accountKey: string, task: () => Promise<T>): Promise<T> {
    const queue = this.queueFor(accountKey);
    return queue.add(async () => {
      await sleep(jitterDelay(this.jitter));
      return task();
    }) as Promise<T>;
  }

  queueSize(accountKey?: string): number {
    if (accountKey) return this.queues.get(accountKey)?.size ?? 0;
    let total = 0;
    for (const q of this.queues.values()) total += q.size;
    return total;
  }

  pendingCount(accountKey?: string): number {
    if (accountKey) return this.queues.get(accountKey)?.pending ?? 0;
    let total = 0;
    for (const q of this.queues.values()) total += q.pending;
    return total;
  }

  clear(): void {
    this.queues.clear();
  }
}
