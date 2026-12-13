import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { BrainConfig } from './config.js';
import { defaultAuthStore } from './auth/store.js';
import { AccountPool } from './auth/pool.js';
import { PlaywrightTransport, authorizationFromUserToken } from './client/transport.js';
import { DeepSeekBrainClient } from './client/client.js';
import { newAuthedPage } from './client/transport.js';

export interface LiveClientHandle {
  client: DeepSeekBrainClient;
  browser: Browser;
  context: BrowserContext;
  page: Page;
}

export async function createDeepSeekClientFromConfig(config: BrainConfig): Promise<LiveClientHandle> {
  const store = defaultAuthStore(config.dataDir);
  const snapshot = store.load();
  if (!snapshot) {
    throw new Error(`no auth snapshot at ${config.authFile}; run "pnpm brain:login" first`);
  }
  const pool = new AccountPool(config.accountsDir);
  if (pool.size === 0) pool.register('default', snapshot);

  const browser = await chromium.launch({ headless: config.headless });
  try {
    const context = await browser.newContext();
    const picked = pool.pick();
    const auth = picked?.snapshot ?? snapshot;
    const page = await newAuthedPage(context, auth.userToken, auth.cookies);
    const transport = new PlaywrightTransport(page, authorizationFromUserToken(auth.userToken));
    const client = new DeepSeekBrainClient({
      config,
      transport,
      accountKey: picked?.label ?? 'default',
    });
    return { client, browser, context, page };
  } catch (error) {
    await browser.close().catch(() => undefined);
    throw error;
  }
}
