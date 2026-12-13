import { join, resolve } from 'node:path';

export interface BrainConfig {
  dataDir: string;
  authFile: string;
  accountsDir: string;
  apiKeyFile: string;
  cdpEndpoint: string | null;
  /** Browser profile used for interactive login: null = sandboxed data/chrome-profile. */
  loginProfileDir: string | null;
  powWorkerOverride: string | null;
  proxyServerUrl: string;
  jitterMinMs: number;
  jitterMaxMs: number;
  jitterEnabled: boolean;
  maxRetries: number;
  headless: boolean;
  maxContextTokens: number;
}

function envString(name: string): string | null {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Resolve the login profile: the "chrome"/"edge" shorthands map to the
 * installed browser's default user-data dir, anything else is a path.
 */
export function resolveLoginProfileDir(value: string): string {
  const key = value.trim().toLowerCase();
  const localAppData = process.env.LOCALAPPDATA ?? '';
  if (key === 'chrome') {
    if (!localAppData) throw new Error('DS_LOGIN_PROFILE=chrome requires LOCALAPPDATA (unsupported platform)');
    return join(localAppData, 'Google', 'Chrome', 'User Data');
  }
  if (key === 'edge') {
    if (!localAppData) throw new Error('DS_LOGIN_PROFILE=edge requires LOCALAPPDATA (unsupported platform)');
    return join(localAppData, 'Microsoft', 'Edge', 'User Data');
  }
  return resolve(value);
}

export function loadBrainConfig(overrides: Partial<BrainConfig> = {}): BrainConfig {
  const dataDir = resolve(overrides.dataDir ?? envString('DS_DATA_DIR') ?? resolve(process.cwd(), 'data'));
  return {
    dataDir,
    authFile: overrides.authFile ?? resolve(dataDir, 'auth.json'),
    accountsDir: overrides.accountsDir ?? resolve(dataDir, 'accounts'),
    apiKeyFile: overrides.apiKeyFile ?? resolve(dataDir, '.api-key'),
    cdpEndpoint: overrides.cdpEndpoint ?? envString('DS_CDP'),
    loginProfileDir: overrides.loginProfileDir ??
      (envString('DS_LOGIN_PROFILE') ? resolveLoginProfileDir(envString('DS_LOGIN_PROFILE') as string) : null),
    powWorkerOverride: overrides.powWorkerOverride ?? envString('DS_POW_JS'),
    proxyServerUrl: overrides.proxyServerUrl ?? envString('DS_PROXY_SERVER') ?? 'https://chat.deepseek.com',
    jitterMinMs: overrides.jitterMinMs ?? Number(envString('DS_JITTER_MIN_MS') ?? 1500),
    jitterMaxMs: overrides.jitterMaxMs ?? Number(envString('DS_JITTER_MAX_MS') ?? 4000),
    jitterEnabled: overrides.jitterEnabled ?? (process.env.DS_DISABLE_JITTER !== '1' && process.env.VITEST !== 'true'),
    maxRetries: overrides.maxRetries ?? Number(envString('DS_MAX_RETRIES') ?? 3),
    headless: overrides.headless ?? process.env.DS_HEADLESS !== '0',
    maxContextTokens: overrides.maxContextTokens ?? Number(envString('DS_MAX_CONTEXT_TOKENS') ?? 120_000),
  };
}
