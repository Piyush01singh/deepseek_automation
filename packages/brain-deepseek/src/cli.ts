import { loadBrainConfig, resolveLoginProfileDir } from './config.js';
import { defaultAuthStore } from './auth/store.js';
import { acquireSnapshot, DEEPSEEK_ORIGIN, interactiveLogin, probeAuth } from './auth/browser.js';
import { createBrainHttpServer } from './server/http.js';

async function probeWithFetch(): Promise<
  (snapshot: { userToken: string; cookies: Array<{ name: string; value: string }> }) => Promise<boolean>
> {
  return (snapshot) => probeAuth(async (path, init) => {
    try {
      const res = await fetch(`${DEEPSEEK_ORIGIN}${path}`, {
        headers: init?.headers,
        signal: AbortSignal.timeout(8_000),
      });
      return { status: res.status, body: await res.text() };
    } catch {
      return { status: 0, body: '' };
    }
  }, snapshot);
}

function flagValue(name: string): string | null {
  const argv = process.argv.slice(3);
  const inline = argv.find((a) => a === `--${name}`);
  if (inline) return argv[argv.indexOf(inline) + 1] ?? null;
  const equals = argv.find((a) => a.startsWith(`--${name}=`));
  return equals ? equals.split('=').slice(1).join('=') : null;
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'help';
  const profileArg = flagValue('profile');
  const cdpArg = flagValue('cdp');
  const config = loadBrainConfig({
    ...(profileArg ? { loginProfileDir: resolveLoginProfileDir(profileArg) } : {}),
    ...(cdpArg ? { cdpEndpoint: cdpArg } : {}),
  });
  if (command === 'verify') {
    await interactiveLogin({ config, store: defaultAuthStore(config.dataDir), verifyChat: true });
    console.log('DeepSeek replied. Session saved. Retry your request in Studio.');
    return;
  }
  if (command === 'login') {
    if (profileArg) console.log(`using system browser profile: ${config.loginProfileDir}`);
    if (cdpArg) console.log(`connecting over CDP: ${config.cdpEndpoint}`);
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
  console.log('usage: brain-cli <login|verify|start>');
  process.exitCode = command === 'help' ? 0 : 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
