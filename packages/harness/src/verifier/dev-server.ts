import { createServer, type Server } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { execa, type ResultPromise } from 'execa';
import { execSync } from 'node:child_process';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

export interface RunningServer {
  url: string;
  port: number;
  stop: () => Promise<void>;
}

function waitForReady(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolvePromise, rejectPromise) => {
    const attempt = async (): Promise<void> => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
        if (res.status < 500) {
          resolvePromise();
          return;
        }
      } catch {
        // retry below
      }
      if (Date.now() > deadline) {
        rejectPromise(new Error(`dev server did not become ready within ${timeoutMs}ms at ${url}`));
        return;
      }
      setTimeout(() => void attempt(), 250);
    };
    void attempt();
  });
}

export function startStaticServer(root: string): Promise<RunningServer> {
  const server: Server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      let filePath = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
      if (filePath === '/' || filePath === '\\') filePath = '/index.html';
      const absolute = join(root, filePath);
      if (!absolute.startsWith(root)) {
        res.writeHead(403);
        res.end('forbidden');
        return;
      }
      let body: Buffer;
      try {
        const info = await stat(absolute);
        body = info.isDirectory() ? await readFile(join(absolute, 'index.html')) : await readFile(absolute);
      } catch {
        const fallback = join(root, 'index.html');
        body = await readFile(fallback);
      }
      res.writeHead(200, { 'content-type': MIME_TYPES[extname(absolute)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end('not found');
    }
  });
  return new Promise((resolvePromise) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolvePromise({
        url: `http://127.0.0.1:${port}`,
        port,
        stop: () => new Promise((resolveStop) => server.close(() => resolveStop())),
      });
    });
  });
}

export interface CommandedServerOptions {
  cwd: string;
  cmd: string;
  port: number;
  readyTimeoutMs?: number;
}

/**
 * Kill the whole process tree of a shell-spawned dev server.
 * On Windows `child.kill()` only terminates cmd.exe, leaving the actual
 * node/vite/next server orphaned and its port bound.
 */
function killProcessTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(-pid, 'SIGKILL');
    }
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already dead
    }
  }
}

export async function startCommandedServer(options: CommandedServerOptions): Promise<RunningServer> {
  const child: ResultPromise = execa(options.cmd, { cwd: options.cwd, shell: true, reject: false });
  const url = `http://127.0.0.1:${options.port}`;
  try {
    await waitForReady(url, options.readyTimeoutMs ?? 60_000);
  } catch (error) {
    killProcessTree(child.pid);
    throw error;
  }
  return {
    url,
    port: options.port,
    stop: async () => {
      killProcessTree(child.pid);
      await child.catch(() => undefined);
    },
  };
}

export function pickDevCommand(root: string, port: number): string | null {
  if (!existsSync(join(root, 'package.json'))) return null;
  if (existsSync(join(root, 'vite.config.ts')) || existsSync(join(root, 'vite.config.js'))) {
    // Pin the host to 127.0.0.1: vite binds to ::1 on Windows otherwise,
    // and the readiness probe polls IPv4 only.
    return `pnpm dev --port ${port} --strictPort --host 127.0.0.1`;
  }
  if (existsSync(join(root, 'next.config.ts')) || existsSync(join(root, 'next.config.js'))) {
    return `pnpm dev -p ${port} -H 127.0.0.1`;
  }
  return null;
}

export async function startDevServer(root: string, preferredPort?: number): Promise<RunningServer> {
  const port = preferredPort ?? (5200 + Math.floor(Math.random() * 400));
  const cmd = pickDevCommand(root, port);
  if (!cmd) return startStaticServer(root);
  return startCommandedServer({ cwd: root, cmd, port });
}
