import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEEPSEEK_ORIGIN, acquireSnapshot, loadBrainConfig } from '@deepseek-automation/brain-deepseek';

export interface BrainStatus {
  authed: boolean;
  message: string;
  dataDir: string;
}

export function defaultBrainStatus(dataDir?: string): BrainStatus {
  const config = loadBrainConfig({});
  const dir = dataDir ?? config.dataDir;
  const authFile = join(dir, 'auth.json');
  if (!existsSync(authFile)) {
    return { authed: false, message: 'no auth.json - run "pnpm brain:login"', dataDir: dir };
  }
  try {
    const raw = JSON.parse(readFileSync(authFile, 'utf8')) as { userToken?: string; savedAt?: string };
    if (!raw.userToken) {
      return { authed: false, message: 'auth.json is missing userToken', dataDir: dir };
    }
    return { authed: true, message: `session saved at ${raw.savedAt ?? 'unknown time'}`, dataDir: dir };
  } catch {
    return { authed: false, message: 'auth.json is unreadable', dataDir: dir };
  }
}

export async function defaultBrainLogin(): Promise<{ ok: boolean; message: string }> {
  const config = loadBrainConfig({});
  const { defaultAuthStore } = await import('@deepseek-automation/brain-deepseek');
  const store = defaultAuthStore(config.dataDir);
  const snapshot = await acquireSnapshot({
    config,
    store,
    probe: async (auth) => {
      try {
        const cookie = auth.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
        const res = await fetch(`${DEEPSEEK_ORIGIN}/api/v0/users/current`, { headers: { cookie } });
        return res.status === 200;
      } catch {
        return false;
      }
    },
  });
  return { ok: Boolean(snapshot.userToken), message: 'login captured and saved to data/auth.json' };
}
