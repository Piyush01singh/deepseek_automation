export class BrainError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options ? { cause: options.cause } : undefined);
    this.name = 'BrainError';
    this.code = code;
  }
}

export class AuthError extends BrainError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('AUTH_ERROR', message, options);
    this.name = 'AuthError';
  }
}

export class PowUpstreamError extends BrainError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('POW_UPSTREAM_ERROR', message, options);
    this.name = 'PowUpstreamError';
  }
}

export class RateLimitError extends BrainError {
  readonly retryAfterMs: number | null;

  constructor(message: string, retryAfterMs: number | null = null, options?: { cause?: unknown }) {
    super('RATE_LIMIT', message, options);
    this.name = 'RateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

export class UpstreamError extends BrainError {
  readonly status: number;

  constructor(status: number, message: string, options?: { cause?: unknown }) {
    super('UPSTREAM_ERROR', message, options);
    this.name = 'UpstreamError';
    this.status = status;
  }
}

export function isRateLimitText(text: string): boolean {
  const t = text.toLowerCase();
  return (
    t.includes('server busy') ||
    t.includes('messages too frequent') ||
    t.includes('rate limit') ||
    t.includes('too many requests')
  );
}
