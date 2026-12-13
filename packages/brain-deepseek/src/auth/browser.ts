import { chromium, type Browser, type BrowserContext, type Cookie } from 'playwright';
import type { BrainConfig } from '../config.js';
import { AuthError } from '../errors.js';
import { AuthStore, snapshotFromBrowserState, type AuthSnapshot, type AuthCookie } from './store.js';

export const DEEPSEEK_ORIGIN = 'https://chat.deepseek.com';

export interface LoginResult {
  snapshot: AuthSnapshot;
}

export async function probeAuth(
  fetcher: (path: string, init?: { headers?: Record<string, string> }) => Promise<{ status: number; body: string }>,
  snapshot: AuthSnapshot,
): Promise<boolean> {
  try {
    const headers: Record<string, string> = { cookie: serializeCookies(snapshot.cookies) };
    const res = await fetcher('/api/v0/users/current', { headers });
    return res.status === 200;
  } catch {
    return false;
  }
}

export function serializeCookies(cookies: AuthCookie[]): string {
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

export interface BrowserAuthOptions {
  config: BrainConfig;
  store: AuthStore;
  headless?: boolean;
  cdpEndpoint?: string | null;
}

export async function captureFromContext(context: BrowserContext, label?: string): Promise<AuthSnapshot> {
  const page = await context.newPage();
  try {
    await page.goto(DEEPSEEK_ORIGIN, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForTimeout(1500);
    const userToken = await page.evaluate(() => window.localStorage.getItem('userToken'));
    if (!userToken) throw new AuthError('userToken missing from localStorage after login');
    const cookies = (await context.cookies(DEEPSEEK_ORIGIN)) as Cookie[];
    return snapshotFromBrowserState(
      userToken,
      cookies.map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        expires: c.expires,
        httpOnly: c.httpOnly,
        secure: c.secure,
      })),
      label,
    );
  } finally {
    await page.close().catch(() => undefined);
  }
}

export async function interactiveLogin(options: BrowserAuthOptions): Promise<LoginResult> {
  const { config, store } = options;
  // Persistent context is required to reuse the chrome-profile dir; passing
  // --user-data-dir to chromium.launch() is rejected by Playwright >= 1.49.
  const context = await chromium.launchPersistentContext(resolveUserDir(config), {
    headless: options.headless ?? false,
    viewport: { width: 1280, height: 800 },
  });
  try {
    await context.addInitScript(() => {
      Object.defineProperty(window, '__dsa_wait_token', { value: true });
    });
    const page = await context.newPage();
    await page.goto(DEEPSEEK_ORIGIN, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page
      .waitForFunction(() => window.localStorage.getItem('userToken') !== null, { timeout: 10 * 60_000 })
      .catch(() => {
        throw new AuthError('login timed out before userToken appeared');
      });
    const snapshot = await captureFromContext(context);
    store.save(snapshot);
    return { snapshot };
  } finally {
    await context.close().catch(() => undefined);
  }
}

export async function connectCdp(cdpEndpoint: string): Promise<{ snapshot: AuthSnapshot; browser: Browser }> {
  let browser: Browser;
  try {
    browser = await chromium.connectOverCDP(cdpEndpoint, { timeout: 10_000 });
  } catch (error) {
    throw new AuthError(`failed to connect to CDP at ${cdpEndpoint}`, { cause: error });
  }
  const contexts = browser.contexts();
  const context = contexts[0];
  if (!context) {
    await browser.close().catch(() => undefined);
    throw new AuthError('CDP browser has no default context');
  }
  const snapshot = await captureFromContext(context);
  return { snapshot, browser };
}

function resolveUserDir(config: BrainConfig): string {
  return `${config.dataDir}/chrome-profile`;
}

export async function acquireSnapshot(
  options: BrowserAuthOptions & { probe: (snapshot: AuthSnapshot) => Promise<boolean> },
): Promise<AuthSnapshot> {
  const { config, store, probe } = options;
  const existing = store.load();
  if (existing && (await probe(existing))) return existing;

  if (config.cdpEndpoint) {
    try {
      const { snapshot, browser } = await connectCdp(config.cdpEndpoint);
      await browser.close().catch(() => undefined);
      store.save(snapshot);
      return snapshot;
    } catch {
      // fall through to visible login
    }
  }

  const { snapshot } = await interactiveLogin({ ...options, headless: false });
  return snapshot;
}
