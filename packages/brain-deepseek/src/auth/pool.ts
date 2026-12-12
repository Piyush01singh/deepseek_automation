import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { authSnapshotSchema, type AuthSnapshot } from './store.js';
import { isRateLimitText } from '../errors.js';

export interface AccountState {
  label: string;
  snapshot: AuthSnapshot;
  cooldownUntil: number;
  uses: number;
}

export interface PoolPick {
  label: string;
  snapshot: AuthSnapshot;
}

export const DEFAULT_COOLDOWN_MS = 60_000;

export class AccountPool {
  private accounts: AccountState[] = [];
  private cursor = 0;

  constructor(accountsDir?: string, private readonly cooldownMs: number = DEFAULT_COOLDOWN_MS) {
    if (accountsDir) this.loadFromDir(accountsDir);
  }

  loadFromDir(dir: string): void {
    this.accounts = [];
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
      try {
        const parsed = authSnapshotSchema.safeParse(JSON.parse(readFileSync(join(dir, entry), 'utf8')));
        if (parsed.success) {
          this.accounts.push({ label: entry.replace(/\.json$/, ''), snapshot: parsed.data, cooldownUntil: 0, uses: 0 });
        }
      } catch {
        // skip unreadable account files
      }
    }
  }

  register(label: string, snapshot: AuthSnapshot): void {
    this.accounts.push({ label, snapshot, cooldownUntil: 0, uses: 0 });
  }

  get size(): number {
    return this.accounts.length;
  }

  available(): AccountState[] {
    const now = Date.now();
    return this.accounts.filter((a) => a.cooldownUntil <= now);
  }

  pick(): PoolPick | null {
    const candidates = this.available();
    if (candidates.length === 0) return null;
    const minUses = Math.min(...candidates.map((a) => a.uses));
    const leastUsed = candidates.filter((a) => a.uses === minUses);
    const chosen = leastUsed[this.cursor % leastUsed.length];
    if (!chosen) return null;
    this.cursor = (this.cursor + 1) % Math.max(leastUsed.length, 1);
    chosen.uses += 1;
    return { label: chosen.label, snapshot: chosen.snapshot };
  }

  markRateLimited(label: string, retryAfterMs?: number | null): void {
    const account = this.accounts.find((a) => a.label === label);
    if (!account) return;
    account.cooldownUntil = Date.now() + Math.max(retryAfterMs ?? this.cooldownMs, this.cooldownMs);
  }

  reset(): void {
    this.accounts = [];
    this.cursor = 0;
  }

  handleFailure(label: string, errorText: string, status?: number): boolean {
    const rateLimited = status === 429 || status === 503 || isRateLimitText(errorText);
    if (rateLimited) this.markRateLimited(label);
    return rateLimited;
  }
}
