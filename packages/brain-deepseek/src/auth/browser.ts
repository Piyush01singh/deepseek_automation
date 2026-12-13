import { chromium, type Browser, type BrowserContext, type Cookie } from 'playwright';
import type { BrainConfig } from '../config.js';
import { AuthError } from '../errors.js';
import { authorizationFromUserToken } from '../client/transport.js';
import { AuthStore, snapshotFromBrowserState, type AuthSnapshot, type AuthCookie } from './store.js';

export const DEEPSEEK_ORIGIN = 'https://chat.deepseek.com';

export interface LoginResult {
  snapshot: AuthSnapshot;
}

export async function probeAuth(
  fetcher: (path: string, init?: { headers?: Record<string, string> }) => Promise<{ status: number; body: string }>,
  snapshot: Pick<AuthSnapshot, 'userToken' | 'cookies'>,
): Promise<boolean> {
  try {
    // DeepSeek's API authenticates via Authorization: Bearer <userToken.value>;
    // cookies alone are rejected with code 40002 Missing Token even for a
    // perfectly valid session, so both are sent.
    const headers: Record<string, string> = {
      cookie: serializeCookies(snapshot.cookies),
      authorization: authorizationFromUserToken(snapshot.userToken),
    };
    const res = await fetcher('/api/v0/users/current', { headers });
    return parseAuthProbe(res.status, res.body).valid;
  } catch {
    return false;
  }
}

/**
 * DeepSeek returns HTTP 200 even for auth failures; the real outcome is the
 * `code` field in the JSON body (0 = ok, 40002/40003 = signed out).
 */
export function parseAuthProbe(status: number, bodyText: string): { valid: boolean; detail: string } {
  if (status !== 200) return { valid: false, detail: `HTTP ${status}` };
  let json: { code?: number; msg?: string } | null = null;
  try {
    json = JSON.parse(bodyText) as { code?: number; msg?: string };
  } catch {
    return { valid: false, detail: 'non-JSON response' };
  }
  if (json && json.code === 0) return { valid: true, detail: 'ok' };
  return { valid: false, detail: json?.msg ?? `code ${String(json?.code ?? 'unknown')}` };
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
  const systemProfile = config.loginProfileDir;
  let context;
  if (systemProfile) {
    try {
      // Reuse the system browser profile (already signed in to DeepSeek).
      context = await chromium.launchPersistentContext(systemProfile, {
        ...stealthLaunchOptions(false),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/singleton|already (be )?in use|Failed to create/i.test(message)) {
        throw new AuthError(
          `system Chrome profile at ${systemProfile} is locked - close all Chrome windows (or set DS_LOGIN_PROFILE to another path) and retry`,
          { cause: error },
        );
      }
      throw new AuthError(`failed to launch system Chrome profile at ${systemProfile}: ${message}`, { cause: error });
    }
  } else {
    // Persistent context is required to reuse the chrome-profile dir; passing
    // --user-data-dir to chromium.launch() is rejected by Playwright >= 1.49.
    context = await launchStealth(resolveUserDir(config), options.headless ?? false);
  }
  try {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      Object.defineProperty(window, '__dsa_wait_token', { value: true });
    });
    // Reuse the tab the persistent context already opened so the user sees
    // the DeepSeek page directly instead of a blank first tab.
    const page = context.pages()[0] ?? (await context.newPage());
    console.log(`[login] opening ${DEEPSEEK_ORIGIN} - sign in if prompted...`);
    await page.goto(DEEPSEEK_ORIGIN, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const deadline = Date.now() + 10 * 60_000;
    let announced = false;
    for (;;) {
      const token = await page
        .waitForFunction(() => window.localStorage.getItem('userToken') !== null, { timeout: 5_000 })
        .then(() => page.evaluate(() => window.localStorage.getItem('userToken')))
        .catch(() => null);
      if (typeof token === 'string' && token.length > 0) {
        // A stale token can sit in localStorage from a previous session;
        // only accept it when DeepSeek's API confirms it is still valid.
        const probe = await page
          .evaluate(async () => {
            const res = await fetch('/api/v0/users/current');
            const json = (await res.json().catch(() => null)) as { code?: number } | null;
            return { status: res.status, code: json?.code ?? null };
          })
          .catch(() => ({ status: 0, code: null }));
        if (probe.status === 200 && probe.code === 0) break;
        if (!announced) {
          announced = true;
          console.log('[login] existing token is no longer valid - waiting for you to sign in (up to 10 minutes)');
        }
      }
      if (Date.now() > deadline) {
        throw new AuthError('login timed out before a valid userToken appeared');
      }
      // If the SPA rendered blank or navigated away, bring it back. The user
      // may close the login window while we wait; surface a clear message
      // instead of Playwright's raw "Target page ... closed" error.
      try {
        if (!page.url().startsWith(DEEPSEEK_ORIGIN)) {
          await page.goto(DEEPSEEK_ORIGIN, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);
        }
        await page.waitForTimeout(2_500);
      } catch (error) {
        if (error instanceof AuthError) throw error;
        throw new AuthError(
          'the login browser window was closed before sign-in completed - run "pnpm brain:login" again',
        );
      }
    }
    console.log('[login] valid DeepSeek session detected - saving auth.json');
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

/**
 * Launch options that look like a normal user browser: real Chrome binary,
 * no --enable-automation flag, and navigator.webdriver hidden. Bot checks
 * (DeepSeek's slider CAPTCHA, AWS WAF) block stock automation browsers.
 */
function stealthLaunchOptions(headless: boolean): Parameters<typeof chromium.launchPersistentContext>[1] {
  return {
    channel: 'chrome',
    headless,
    viewport: { width: 1280, height: 800 },
    ignoreDefaultArgs: ['--enable-automation'],
    args: ['--disable-blink-features=AutomationControlled'],
  };
}

async function launchStealth(profileDir: string, headless: boolean) {
  try {
    return await chromium.launchPersistentContext(profileDir, stealthLaunchOptions(headless));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/executable doesn't exist|channel/i.test(message)) {
      // Real Chrome not installed - fall back to the bundled Chromium
      // (bot checks are more likely to trigger, but sign-in still works).
      const options = stealthLaunchOptions(headless);
      delete (options as { channel?: string }).channel;
      return chromium.launchPersistentContext(profileDir, options);
    }
    throw error;
  }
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
