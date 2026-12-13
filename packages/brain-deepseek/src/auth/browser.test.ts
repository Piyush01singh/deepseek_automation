import { describe, expect, it } from 'vitest';
import { parseAuthProbe, probeAuth, serializeCookies } from './browser.js';
import type { AuthSnapshot } from './store.js';

function snapshot(): Pick<AuthSnapshot, 'userToken' | 'cookies'> {
  return {
    // The wrapper shape DeepSeek stores in localStorage.
    userToken: '{"value":"tok-123","__version":"0"}',
    cookies: [
      { name: 'ds_session_id', value: 'abc' },
      { name: 'aws-waf-token', value: 'waf' },
    ],
  };
}

describe('probeAuth', () => {
  it('sends both the Bearer token and cookies - cookies alone are rejected (40002)', async () => {
    let seenHeaders: Record<string, string> | undefined;
    const valid = await probeAuth(async (_path, init) => {
      seenHeaders = init?.headers;
      return { status: 200, body: '{"code":0}' };
    }, snapshot());
    expect(valid).toBe(true);
    expect(seenHeaders?.authorization).toBe('Bearer tok-123');
    expect(seenHeaders?.cookie).toBe('ds_session_id=abc; aws-waf-token=waf');
  });

  it('reports invalid when the API returns a signed-out code', async () => {
    const valid = await probeAuth(async () => ({ status: 200, body: '{"code":40002,"msg":"Missing Token"}' }), snapshot());
    expect(valid).toBe(false);
  });

  it('survives fetcher throws', async () => {
    const valid = await probeAuth(async () => {
      throw new Error('network down');
    }, snapshot());
    expect(valid).toBe(false);
  });
});

describe('parseAuthProbe', () => {
  it('treats code 0 as valid even inside HTTP 200 bodies that look odd', () => {
    expect(parseAuthProbe(200, '{"code":0,"data":{}}')).toEqual({ valid: true, detail: 'ok' });
    expect(parseAuthProbe(200, '{"code":40003,"msg":"You have signed out"}')).toEqual({
      valid: false,
      detail: 'You have signed out',
    });
    expect(parseAuthProbe(500, 'oops')).toEqual({ valid: false, detail: 'HTTP 500' });
    expect(parseAuthProbe(200, 'not json')).toEqual({ valid: false, detail: 'non-JSON response' });
  });
});

describe('serializeCookies', () => {
  it('joins cookies as name=value pairs', () => {
    expect(serializeCookies([{ name: 'a', value: '1' }, { name: 'b', value: '2' }])).toBe('a=1; b=2');
  });
});
