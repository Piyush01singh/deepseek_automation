import { describe, expect, it, vi } from 'vitest';
import type { BrainConfig } from '../config.js';
import type { AuthStore } from './store.js';

const mocks = vi.hoisted(() => {
  const page = {
    goto: vi.fn().mockResolvedValue(undefined),
    waitForFunction: vi.fn().mockResolvedValue(undefined),
    waitForTimeout: vi.fn().mockResolvedValue(undefined),
    evaluate: vi.fn().mockResolvedValue('user-token-from-login'),
    close: vi.fn().mockResolvedValue(undefined),
  };
  const context = {
    addInitScript: vi.fn().mockResolvedValue(undefined),
    newPage: vi.fn().mockResolvedValue(page),
    cookies: vi.fn().mockResolvedValue([]),
    close: vi.fn().mockResolvedValue(undefined),
  };
  return { page, context };
});

vi.mock('playwright', () => ({
  chromium: {
    launch: vi.fn(),
    launchPersistentContext: vi.fn().mockResolvedValue(mocks.context),
  },
}));

const { chromium } = await import('playwright');
const { interactiveLogin } = await import('./browser.js');

function fakeConfig(): BrainConfig {
  return { dataDir: 'test-data', authFile: 'test-data/auth.json' } as unknown as BrainConfig;
}

function fakeStore(): AuthStore {
  return {
    load: () => null,
    save: vi.fn(),
  } as unknown as AuthStore;
}

describe('interactiveLogin', () => {
  it('uses launchPersistentContext with the chrome-profile dir instead of --user-data-dir', async () => {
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
});
