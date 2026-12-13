import { describe, expect, it, vi } from 'vitest';
import { chromium } from 'playwright';
import { acquireSnapshot, interactiveLogin } from './browser.js';
import { AuthStore, tempAuthFile } from './store.js';
import { loadBrainConfig } from '../config.js';

it.each([false, true])('verifies the browser token before saving a new login (verifyChat=%s)', async verifyChat => {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const store = new AuthStore(tempAuthFile());
  const launch = vi.spyOn(chromium, 'launchPersistentContext').mockResolvedValue(context);
  try {
    await context.route('https://chat.deepseek.com/**', async route => {
      if (route.request().url().endsWith('/chat/completion')) {
        await route.fulfill({ contentType: 'text/event-stream', body: 'data: {"response_message_id":2}\n\n' });
      } else if (route.request().url().endsWith('/users/current')) {
        if (route.request().headers().authorization !== 'Bearer tok-123') {
          await context.close();
          return;
        }
        await route.fulfill({ json: { code: 0 } });
      } else {
        await route.fulfill({ contentType: 'text/html', body:
          '<script>localStorage.userToken=JSON.stringify({value:"tok-123"})</script>' });
      }
    });
    const login = interactiveLogin({ config: loadBrainConfig(), store, verifyChat });
    if (verifyChat) {
      const page = await context.waitForEvent('page');
      await page.waitForURL('https://chat.deepseek.com/');
      expect(store.load()).toBeNull();
      await page.evaluate(async () => { await fetch('/api/v0/chat/completion'); });
    }
    await login;
    expect(store.load()?.userToken).toBe('{"value":"tok-123"}');
    const saved = await acquireSnapshot({ config: loadBrainConfig(), store, probe: async () => true });
    expect(saved.userToken).toBe('{"value":"tok-123"}');
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0]?.[1]).toMatchObject({ chromiumSandbox: true, viewport: null });
  } finally {
    launch.mockRestore();
    store.delete();
    await browser.close();
  }
});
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
