import { loadBrainConfig, resolveLoginProfileDir } from './config.js';
import { defaultAuthStore } from './auth/store.js';
import { acquireSnapshot, parseAuthProbe, DEEPSEEK_ORIGIN } from './auth/browser.js';
import { createBrainHttpServer } from './server/http.js';

async function probeWithFetch(): Promise<(snapshot: { cookies: Array<{ name: string; value: string }> }) => Promise<boolean>> {
  return async (snapshot) => {
    try {
      const cookie = snapshot.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
      const res = await fetch(`${DEEPSEEK_ORIGIN}/api/v0/users/current`, { headers: { cookie } });
      return parseAuthProbe(res.status, await res.text()).valid;
    } catch {
      return false;
    }
  };
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'help';
  const profileArg = process.argv
    .slice(3)
    .filter((arg) => arg.startsWith('--profile'))
    .map((arg) => arg.split('=')[1] ?? process.argv[process.argv.indexOf(arg) + 1])
    .find((value) => Boolean(value)) ?? null;
  const config = profileArg
    ? loadBrainConfig({ loginProfileDir: resolveLoginProfileDir(profileArg) })
    : loadBrainConfig();
  if (command === 'login') {
    if (profileArg) console.log(`using system browser profile: ${config.loginProfileDir}`);
    const store = defaultAuthStore(config.dataDir);
    const probe = await probeWithFetch();
    const snapshot = await acquireSnapshot({ config, store, probe, headless: false });
    console.log(`auth saved to ${config.authFile} (account: ${snapshot.accountLabel ?? 'default'})`);
    return;
  }
  if (command === 'start') {
    const { createDeepSeekClientFromConfig } = await import('./factory.js');
    const { client } = await createDeepSeekClientFromConfig(config);
    const { start, stop } = createBrainHttpServer({ apiKeyFile: config.apiKeyFile, client });
    const { port } = await start();
    console.log(`brain proxy listening on http://127.0.0.1:${port} (api key at ${config.apiKeyFile})`);
    const shutdown = async () => {
      await stop();
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
    return;
  }
  console.log('usage: brain-cli <login|start>');
  process.exitCode = command === 'help' ? 0 : 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
