import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCommand, type RunResult } from '../tools/runner.js';
import { startDevServer, type RunningServer } from './dev-server.js';
import { auditAllViewports, auditHasErrors, isBrowserAvailable, type AuditResult } from './audit.js';
import { formatVerificationReport } from './report.js';

export interface VerificationResult {
  passed: boolean;
  tsc: RunResult | null;
  build: RunResult | null;
  audits: AuditResult[];
  report: string;
  serverUrl: string | null;
  browserAvailable: boolean;
}

export interface VerifierOptions {
  workspaceRoot: string;
  skipTsc?: boolean;
  skipBuild?: boolean;
  skipBrowser?: boolean;
  navigationTimeoutMs?: number;
  devServerPort?: number;
}

function hasBuildScript(root: string): boolean {
  try {
    const raw = readFileSync(join(root, 'package.json'), 'utf8');
    const pkg = JSON.parse(raw) as { scripts?: Record<string, string> };
    return typeof pkg.scripts?.build === 'string';
  } catch {
    return false;
  }
}

async function safeStop(server: RunningServer | null): Promise<void> {
  await server?.stop().catch(() => undefined);
}

export async function verifySite(options: VerifierOptions): Promise<VerificationResult> {
  const root = options.workspaceRoot;
  let tsc: RunResult | null = null;
  let build: RunResult | null = null;
  let audits: AuditResult[] = [];
  let server: RunningServer | null = null;
  let serverUrl: string | null = null;

  try {
    if (!options.skipTsc && existsSync(join(root, 'tsconfig.json'))) {
      tsc = await runCommand('tsc --noEmit', { cwd: root });
      if (!tsc.ok) return finish(options, tsc, build, audits, server, serverUrl, false, true);
    }

    if (!options.skipBuild && hasBuildScript(root)) {
      build = await runCommand('pnpm build', { cwd: root, timeoutMs: 180_000 });
      if (!build.ok) return finish(options, tsc, build, audits, server, serverUrl, false, true);
    }

    if (options.skipBrowser || !(await isBrowserAvailable())) {
      return finish(options, tsc, build, audits, server, serverUrl, true, false);
    }

    server = await startDevServer(root, options.devServerPort);
    serverUrl = server.url;
    audits = await auditAllViewports(server.url, { navigationTimeoutMs: options.navigationTimeoutMs });
    const passed = !audits.some(auditHasErrors);
    return finish(options, tsc, build, audits, server, serverUrl, passed, true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/browserType\.launch|libglib|missing libraries|chrome-headless-shell/i.test(message)) {
      return finish(options, tsc, build, audits, server, serverUrl, true, false);
    }
    const synthetic: AuditResult = {
      viewport: { name: 'desktop', width: 1280, height: 800 },
      url: serverUrl ?? '(not started)',
      consoleErrors: [],
      pageErrors: [{ kind: 'verifier_error', detail: message.slice(0, 400) }],
      networkErrors: [],
      layoutIssues: [],
      ariaSnapshot: '',
    };
    return finish(options, tsc, build, [synthetic], server, serverUrl, false, true);
  }
}

function finish(
  options: VerifierOptions,
  tsc: RunResult | null,
  build: RunResult | null,
  audits: AuditResult[],
  server: RunningServer | null,
  serverUrl: string | null,
  passed: boolean,
  browserAvailable: boolean,
): VerificationResult {
  const report = formatVerificationReport({
    tsc: tsc ? { ok: tsc.ok, output: [tsc.stdout, tsc.stderr].filter(Boolean).join('\n') } : null,
    build: build ? { ok: build.ok, output: [build.stdout, build.stderr].filter(Boolean).join('\n') } : null,
    audits,
    browserAvailable,
  });
  void safeStop(server);
  return { passed, tsc, build, audits, report, serverUrl: options.skipBrowser ? null : serverUrl, browserAvailable };
}
