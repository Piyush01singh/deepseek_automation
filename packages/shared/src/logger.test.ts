import { describe, expect, it, vi } from 'vitest';
import { createLogger, redactEmbeddedSecrets, redactValue } from './logger.js';

describe('redactValue', () => {
  it('redacts secret-like keys', () => {
    const input = { userToken: 'abc', cookie: 'c=1', apiKey: 'k', nested: { password: 'p', safe: 1 } };
    const out = redactValue(input) as Record<string, unknown>;
    expect(out['userToken']).toBe('[REDACTED]');
    expect(out['cookie']).toBe('[REDACTED]');
    expect(out['apiKey']).toBe('[REDACTED]');
    const nested = out['nested'] as Record<string, unknown>;
    expect(nested['password']).toBe('[REDACTED]');
    expect(nested['safe']).toBe(1);
  });

  it('redacts secrets embedded in strings', () => {
    expect(redactEmbeddedSecrets('userToken=abc123 and ds_session_id: xyz')).not.toContain('abc123');
    expect(redactEmbeddedSecrets('userToken=abc123')).toContain('[REDACTED]');
  });

  it('handles arrays and errors', () => {
    const out = redactValue([new Error('userToken: hello'), { token: 't' }]) as unknown[];
    expect(JSON.stringify(out)).toContain('[REDACTED]');
  });
});

describe('createLogger', () => {
  it('emits structured json to stdout', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const log = createLogger({ scope: 'test' });
    log.info('hello', { userToken: 'secret' });
    expect(write).toHaveBeenCalled();
    const line = String(write.mock.calls[0]?.[0]);
    const parsed = JSON.parse(line) as { scope: string; msg: string; meta: Record<string, string> };
    expect(parsed.scope).toBe('test');
    expect(parsed.meta['userToken']).toBe('[REDACTED]');
    write.mockRestore();
  });

  it('supports child loggers and level filtering', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const log = createLogger({ scope: 'a' }).child('b');
    log.debug('nope');
    expect(write).not.toHaveBeenCalled();
    log.warn('yes');
    expect(write).toHaveBeenCalled();
    write.mockRestore();
  });
});
