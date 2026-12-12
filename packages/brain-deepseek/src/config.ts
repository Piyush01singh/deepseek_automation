import { resolve } from 'node:path';

export interface BrainConfig {
  dataDir: string;
  authFile: string;
  accountsDir: string;
  apiKeyFile: string;
  cdpEndpoint: string | null;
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

export function loadBrainConfig(overrides: Partial<BrainConfig> = {}): BrainConfig {
  const dataDir = resolve(overrides.dataDir ?? envString('DS_DATA_DIR') ?? resolve(process.cwd(), 'data'));
  return {
    dataDir,
    authFile: overrides.authFile ?? resolve(dataDir, 'auth.json'),
    accountsDir: overrides.accountsDir ?? resolve(dataDir, 'accounts'),
    apiKeyFile: overrides.apiKeyFile ?? resolve(dataDir, '.api-key'),
    cdpEndpoint: overrides.cdpEndpoint ?? envString('DS_CDP'),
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
