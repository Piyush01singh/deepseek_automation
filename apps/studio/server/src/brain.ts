import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEEPSEEK_ORIGIN,
  authorizationFromUserToken,
  loadBrainConfig,
  parseAuthProbe,
} from '@deepseek-automation/brain-deepseek';

export interface BrainStatus {
  authed: boolean;
  message: string;
  dataDir: string;
}

const STATUS_CACHE_TTL_MS = 30_000;
let cachedStatus: { at: number; token: string | null; result: BrainStatus } | null = null;

/** Testing hook: clears the live-status cache. */
export function resetBrainStatusCache(): void {
  cachedStatus = null;
}

function fileStatus(dataDir?: string): {
  base: BrainStatus;
  cookies: Array<{ name: string; value: string }>;
  userToken: string | null;
} {
  const configDir = dataDir ?? loadBrainConfig({}).dataDir;
  const authFile = join(configDir, 'auth.json');
  const base: BrainStatus = { authed: false, message: '', dataDir: configDir };
  if (!existsSync(authFile)) {
    return { base: { ...base, message: 'no auth.json - run "pnpm brain:login"' }, cookies: [], userToken: null };
  }
  try {
    const raw = JSON.parse(readFileSync(authFile, 'utf8')) as {
      userToken?: string;
      cookies?: Array<{ name: string; value: string }>;
      savedAt?: string;
    };
    if (!raw.userToken) {
      return { base: { ...base, message: 'auth.json is missing userToken' }, cookies: [], userToken: null };
    }
    return {
      base: { ...base, authed: true, message: `session saved at ${raw.savedAt ?? 'unknown time'}` },
      cookies: raw.cookies ?? [],
      userToken: raw.userToken,
    };
  } catch {
    return { base: { ...base, message: 'auth.json is unreadable' }, cookies: [], userToken: null };
  }
}

/**
 * File presence alone is not enough: DeepSeek sessions expire server-side
 * while auth.json still exists. Validate the saved cookies against the live
 * API (cached briefly so UI polling does not spam DeepSeek).
 */
export async function defaultBrainStatus(dataDir?: string): Promise<BrainStatus> {
  const { base, cookies, userToken } = fileStatus(dataDir);
  if (!base.authed) return base;

  const now = Date.now();
  if (cachedStatus && cachedStatus.token === userToken && now - cachedStatus.at < STATUS_CACHE_TTL_MS) {
    return { ...cachedStatus.result, dataDir: base.dataDir };
  }

  let result: BrainStatus;
  try {
    // DeepSeek's API authenticates via Authorization: Bearer <userToken.value>;
    // probing with cookies alone is rejected (code 40002) even for a valid
    // session, which made the UI show "DeepSeek offline" while connected.
    const res = await fetch(`${DEEPSEEK_ORIGIN}/api/v0/users/current`, {
      headers: {
        cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; '),
        authorization: authorizationFromUserToken(userToken as string),
      },
      signal: AbortSignal.timeout(8_000),
    });
    const probe = parseAuthProbe(res.status, await res.text());
    result = probe.valid
      ? { ...base, authed: true, message: 'DeepSeek session valid' }
      : { ...base, authed: false, message: `DeepSeek session expired (${probe.detail}) - run "pnpm brain:login"` };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result = { ...base, authed: false, message: `could not reach DeepSeek to verify session: ${message}` };
  }
  cachedStatus = { at: now, token: userToken, result };
  return { ...result, dataDir: base.dataDir };
}

export async function defaultBrainLogin(): Promise<{ ok: boolean; message: string }> {
  const { defaultAuthStore, acquireSnapshot } = await import('@deepseek-automation/brain-deepseek');
  const config = loadBrainConfig({});
  const store = defaultAuthStore(config.dataDir);
  const snapshot = await acquireSnapshot({
    config,
    store,
    probe: async (auth) => {
      try {
        const res = await fetch(`${DEEPSEEK_ORIGIN}/api/v0/users/current`, {
          signal: AbortSignal.timeout(8000),
          headers: {
            cookie: auth.cookies.map((c) => `${c.name}=${c.value}`).join('; '),
            authorization: authorizationFromUserToken(auth.userToken),
          },
        });
        return parseAuthProbe(res.status, await res.text()).valid;
      } catch {
        return false;
      }
    },
  });
  resetBrainStatusCache();
  return { ok: Boolean(snapshot.userToken), message: 'login captured and saved to data/auth.json' };
}
