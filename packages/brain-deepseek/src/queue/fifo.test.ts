import { describe, expect, it, vi } from 'vitest';
import { PerAccountQueue, jitterDelay, withRetries, defaultRetryClassifier } from './fifo.js';

const NO_JITTER = { minMs: 0, maxMs: 0, enabled: false };

describe('PerAccountQueue', () => {
  it('serializes tasks per account while running accounts in parallel', async () => {
    const queue = new PerAccountQueue(NO_JITTER);
    const events: string[] = [];
    const task = (key: string, ms: number) => async () => {
      events.push(`start:${key}`);
      await new Promise((r) => setTimeout(r, ms));
      events.push(`end:${key}`);
    };
    await Promise.all([
      queue.enqueue('a', task('a', 15)),
      queue.enqueue('a', task('a', 5)),
      queue.enqueue('b', task('b', 5)),
    ]);
    expect(events.indexOf('end:a')).toBeLessThan(events.indexOf('start:a', 1));
    expect(events.indexOf('start:b')).toBeLessThan(events.indexOf('end:a'));
  });

  it('preserves FIFO order per account', async () => {
    const queue = new PerAccountQueue(NO_JITTER);
    const order: number[] = [];
    await Promise.all(
      [0, 1, 2, 3, 4].map((n) => queue.enqueue('a', async () => {
        await new Promise((r) => setTimeout(r, (4 - n) * 5));
        order.push(n);
      })),
    );
    expect(order).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('jitterDelay', () => {
  it('is disabled when enabled=false', () => {
    expect(jitterDelay({ minMs: 1500, maxMs: 4000, enabled: false })).toBe(0);
  });
  it('stays within bounds', () => {
    const options = { minMs: 1500, maxMs: 4000, enabled: true };
    for (let i = 0; i < 50; i++) {
      const value = jitterDelay(options, Math.random);
      expect(value).toBeGreaterThanOrEqual(1500);
      expect(value).toBeLessThanOrEqual(4000);
    }
  });
});

describe('withRetries', () => {
  it('retries 503 errors up to max and then succeeds', async () => {
    let attempts = 0;
    const result = await withRetries(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          const error = new Error('Server busy') as Error & { status: number };
          error.status = 503;
          throw error;
        }
        return 'ok';
      },
      { maxRetries: 3, baseDelayMs: 1, jitter: NO_JITTER },
    );
    expect(result).toBe('ok');
    expect(attempts).toBe(3);
  });

  it('does not retry non-retryable errors', async () => {
    let attempts = 0;
    await expect(
      withRetries(
        async () => {
          attempts += 1;
          throw new Error('auth failed');
        },
        { maxRetries: 3, baseDelayMs: 1, jitter: NO_JITTER },
      ),
    ).rejects.toThrow('auth failed');
    expect(attempts).toBe(1);
  });

  it('gives up after maxRetries', async () => {
    const onRetry = vi.fn();
    let attempts = 0;
    await expect(
      withRetries(
        async () => {
          attempts += 1;
          throw Object.assign(new Error('too many requests'), { status: 429 });
        },
        { maxRetries: 2, baseDelayMs: 1, jitter: NO_JITTER, onRetry },
      ),
    ).rejects.toThrow('too many requests');
    expect(attempts).toBe(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});

describe('defaultRetryClassifier', () => {
  it('classifies busy text and statuses as retryable', () => {
    expect(defaultRetryClassifier(new Error('Messages too frequent')).retryable).toBe(true);
    expect(defaultRetryClassifier(Object.assign(new Error('x'), { status: 503 })).retryable).toBe(true);
    expect(defaultRetryClassifier(new Error('bad input')).retryable).toBe(false);
  });
});
