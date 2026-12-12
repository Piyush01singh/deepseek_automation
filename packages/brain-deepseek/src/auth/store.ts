import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';

export const cookieSchema = z.object({
  name: z.string(),
  value: z.string(),
  domain: z.string().optional(),
  path: z.string().optional(),
  expires: z.number().optional(),
  httpOnly: z.boolean().optional(),
  secure: z.boolean().optional(),
});

export const authSnapshotSchema = z.object({
  userToken: z.string().min(1),
  cookies: z.array(cookieSchema),
  savedAt: z.number(),
  accountLabel: z.string().optional(),
});

export type AuthCookie = z.infer<typeof cookieSchema>;
export type AuthSnapshot = z.infer<typeof authSnapshotSchema>;

export class AuthStore {
  constructor(private readonly filePath: string) {}

  load(): AuthSnapshot | null {
    if (!existsSync(this.filePath)) return null;
    try {
      const parsed = authSnapshotSchema.safeParse(JSON.parse(readFileSync(this.filePath, 'utf8')));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  save(snapshot: AuthSnapshot): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = join(dirname(this.filePath), `.${this.fileName()}.tmp-${process.pid}-${Date.now()}`);
    writeFileSync(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.filePath);
  }

  delete(): void {
    try {
      rmSync(this.filePath, { force: true });
    } catch {
      // best effort
    }
  }

  private fileName(): string {
    return resolve(this.filePath).split(/[\\/]/).pop() ?? 'auth.json';
  }
}

export function defaultAuthStore(dataDir: string): AuthStore {
  return new AuthStore(join(dataDir, 'auth.json'));
}

export function snapshotFromBrowserState(
  userToken: string,
  cookies: AuthCookie[],
  accountLabel?: string,
): AuthSnapshot {
  return {
    userToken,
    cookies: cookies.filter((c) => typeof c.name === 'string' && typeof c.value === 'string'),
    savedAt: Date.now(),
    ...(accountLabel ? { accountLabel } : {}),
  };
}

export function tempAuthFile(): string {
  return join(tmpdir(), `dsa-auth-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
}
