import { describe, expect, it, vi } from 'vitest';
import type { BrainConfig } from '../config.js';
import type { AuthStore } from './store.js';

const mocks = vi.hoisted(() => {
  const mockState = { probes: [] as Array<{ status: number; code: number }> };
  const page = {
    goto: vi.fn().mockResolvedValue(undefined),
    waitForFunction: vi.fn().mockResolvedValue(undefined),
    waitForTimeout: vi.fn().mockResolvedValue(undefined),
    url: vi.fn().mockReturnValue('https://chat.deepseek.com/'),
    // `evaluate` dispatches on the callback source: token reads return the
    // localStorage token, users/current probes replay queued responses.
    evaluate: vi.fn(async (fn: () => unknown) => {
      const src = String(fn);
      if (src.includes('users/current')) {
        const next = mockState.probes.shift() ?? { status: 200, code: 0 };
        return next;
      }
      return 'user-token-from-login';
    }),
    close: vi.fn().mockResolvedValue(undefined),
  };
  const context = {
    addInitScript: vi.fn().mockResolvedValue(undefined),
    pages: vi.fn().mockReturnValue([page]),
    newPage: vi.fn().mockResolvedValue(page),
    cookies: vi.fn().mockResolvedValue([]),
    close: vi.fn().mockResolvedValue(undefined),
  };
  return { page, mockState, context };
});

vi.mock('playwright', () => ({
  chromium: {
    launch: vi.fn(),
    launchPersistentContext: vi.fn().mockResolvedValue(mocks.context),
  },
}));

const { chromium } = await import('playwright');
const { interactiveLogin, parseAuthProbe } = await import('./browser.js');

function fakeConfig(): BrainConfig {
  return { dataDir: 'test-data', authFile: 'test-data/auth.json' } as unknown as BrainConfig;
}

function fakeStore(): AuthStore {
  return {
    load: () => null,
    save: vi.fn(),
  } as unknown as AuthStore;
}

describe('parseAuthProbe', () => {
  it('accepts only HTTP 200 with body code 0', () => {
    expect(parseAuthProbe(200, '{"code":0,"msg":"","data":{}}')).toEqual({ valid: true, detail: 'ok' });
  });

  it('rejects signed-out responses that still return HTTP 200', () => {
    const result = parseAuthProbe(200, '{"code":40003,"msg":"INVALID_TOKEN","data":null}');
    expect(result.valid).toBe(false);
    expect(result.detail).toBe('INVALID_TOKEN');
  });

  it('rejects non-200 and non-JSON responses', () => {
    expect(parseAuthProbe(403, '<html>blocked</html>').valid).toBe(false);
    expect(parseAuthProbe(200, '<html>challenge</html>').valid).toBe(false);
  });
});

describe('interactiveLogin', () => {
  it('uses launchPersistentContext with the chrome-profile dir instead of --user-data-dir', async () => {
    mocks.mockState.probes = [{ status: 200, code: 0 }];
    const result = await interactiveLogin({
      config: fakeConfig(),
      store: fakeStore(),
      headless: false,
    });

    expect(chromium.launch).not.toHaveBeenCalled();
    expect(chromium.launchPersistentContext).toHaveBeenCalledTimes(1);
    const [userDir, launchOptions] = vi.mocked(chromium.launchPersistentContext).mock.calls[0] ?? [];
    expect(String(userDir)).toContain('chrome-profile');
    expect(launchOptions).toMatchObject({ headless: false, viewport: { width: 1280, height: 800 } });
    expect(result.snapshot.userToken).toBe('user-token-from-login');
  });

  it('keeps waiting when a stale localStorage token fails validation, then captures a valid one', async () => {
    mocks.mockState.probes = [{ status: 200, code: 40003 }, { status: 200, code: 0 }];
    const save = vi.fn();
    const result = await interactiveLogin({
      config: fakeConfig(),
      store: { load: () => null, save } as unknown as AuthStore,
      headless: false,
    });

    // One rejection loop iteration happened before the valid token.
    expect(mocks.page.waitForTimeout).toHaveBeenCalledWith(2_500);
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.snapshot.userToken).toBe('user-token-from-login');
  });

  it('launches the system Chrome profile when loginProfileDir is configured', async () => {
    mocks.mockState.probes = [{ status: 200, code: 0 }];
    await interactiveLogin({
      config: { ...fakeConfig(), loginProfileDir: 'C:/Users/test/Google/Chrome/User Data' },
      store: fakeStore(),
      headless: false,
    });

    const [userDir, launchOptions] = vi.mocked(chromium.launchPersistentContext).mock.calls.at(-1) ?? [];
    expect(String(userDir)).toContain('Chrome');
    expect(launchOptions).toMatchObject({ channel: 'chrome', headless: false });
  });
});
