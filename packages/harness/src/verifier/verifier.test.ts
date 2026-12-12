import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStaticServer, pickDevCommand, type RunningServer } from './dev-server.js';
import { auditUrl, auditAllViewports, auditHasErrors, isBrowserAvailable } from './audit.js';
import { formatVerificationReport } from './report.js';
import { verifySite } from './verifier.js';

describe('startStaticServer', () => {
  let root: string;
  let server: RunningServer;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'static-'));
    writeFileSync(join(root, 'index.html'), '<html><body><h1>Hello</h1></body></html>');
    mkdirSync(join(root, 'assets'), { recursive: true });
    writeFileSync(join(root, 'assets/app.js'), 'console.log("ok");');
    server = await startStaticServer(root);
  });

  afterAll(async () => {
    await server?.stop();
  });

  it('serves index.html at the root on an ephemeral port', async () => {
    expect(server.port).toBeGreaterThan(0);
    const res = await fetch(server.url);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<h1>Hello</h1>');
  });

  it('serves nested assets with correct mime', async () => {
    const res = await fetch(`${server.url}/assets/app.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/javascript');
  });
});

describe('auditUrl (real headless chromium)', () => {
  let cleanServer: RunningServer;
  let brokenServer: RunningServer;

  beforeAll(async () => {
    const cleanRoot = mkdtempSync(join(tmpdir(), 'audit-clean-'));
    writeFileSync(
      join(cleanRoot, 'index.html'),
      '<html><body><main><section><h1>Clean site</h1><p>content</p></section></main></body></html>',
    );
    cleanServer = await startStaticServer(cleanRoot);

    const brokenRoot = mkdtempSync(join(tmpdir(), 'audit-broken-'));
    writeFileSync(
      join(brokenRoot, 'index.html'),
      [
        '<html><body><div id="root"></div><main><section style="height:0">x</section></main>',
        '<img src="missing.png" />',
        '<script>console.error("boom");</script>',
        '<script>throw new Error("page exploded");</script>',
        '</body></html>',
      ].join(''),
    );
    brokenServer = await startStaticServer(brokenRoot);
  });

  afterAll(async () => {
    await cleanServer?.stop();
    await brokenServer?.stop();
  });

  it('passes a healthy page on both viewports', async (ctx) => {
    if (!(await isBrowserAvailable())) return ctx.skip(true, 'chromium unavailable in sandbox');
    const audits = await auditAllViewports(cleanServer.url, { navigationTimeoutMs: 20_000 });
    expect(audits).toHaveLength(2);
    for (const audit of audits) {
      expect(audit.pageErrors).toEqual([]);
      expect(audit.consoleErrors).toEqual([]);
      expect(audit.layoutIssues).toEqual([]);
      expect(audit.ariaSnapshot).toContain('Clean site');
    }
  }, 60_000);

  it('detects console errors, page errors, broken images, empty mount, and zero-height sections', async (ctx) => {
    if (!(await isBrowserAvailable())) return ctx.skip(true, 'chromium unavailable in sandbox');
    const audit = await auditUrl(brokenServer.url, { name: 'desktop', width: 1280, height: 800 }, { navigationTimeoutMs: 20_000 });
    expect(audit.consoleErrors.some((e) => e.detail.includes('boom'))).toBe(true);
    expect(audit.pageErrors.some((e) => e.detail.includes('page exploded'))).toBe(true);
    expect(audit.layoutIssues.some((i) => i.kind === 'broken_image')).toBe(true);
    expect(audit.layoutIssues.some((i) => i.kind === 'empty_mount')).toBe(true);
    expect(audit.layoutIssues.some((i) => i.kind === 'zero_height_section')).toBe(true);
    expect(auditHasErrors(audit)).toBe(true);
  }, 60_000);

  it('flags a horizontally overflowing page', async (ctx) => {
    if (!(await isBrowserAvailable())) return ctx.skip(true, 'chromium unavailable in sandbox');
    const overflowRoot = mkdtempSync(join(tmpdir(), 'audit-overflow-'));
    writeFileSync(
      join(overflowRoot, 'index.html'),
      '<html><body><main><div style="width:3000px;height:10px;background:red">wide</div></main></body></html>',
    );
    const server = await startStaticServer(overflowRoot);
    try {
      const audit = await auditUrl(server.url, { name: 'desktop', width: 1280, height: 800 }, { navigationTimeoutMs: 20_000 });
      expect(audit.layoutIssues.some((i) => i.kind === 'horizontal_overflow')).toBe(true);
    } finally {
      await server.stop();
    }
  }, 60_000);
});

describe('formatVerificationReport', () => {
  it('renders PASS with clean inputs', () => {
    const report = formatVerificationReport({
      tsc: { ok: true, output: '' },
      build: { ok: true, output: '' },
      audits: [
        {
          viewport: { name: 'desktop', width: 1280, height: 800 },
          url: 'http://x',
          consoleErrors: [],
          pageErrors: [],
          networkErrors: [],
          layoutIssues: [],
          ariaSnapshot: '- heading "Hi"',
        },
      ],
    });
    expect(report).toContain('**Verdict: PASS**');
    expect(report).toContain('OK');
    expect(report).toContain('- heading "Hi"');
  });

  it('renders FAIL with failing details', () => {
    const report = formatVerificationReport({
      tsc: { ok: false, output: 'error TS2345: something broke' },
      build: null,
      audits: [
        {
          viewport: { name: 'mobile', width: 390, height: 844 },
          url: 'http://x',
          consoleErrors: [{ kind: 'console.error', detail: 'boom' }],
          pageErrors: [],
          networkErrors: [],
          layoutIssues: [],
          ariaSnapshot: '',
        },
      ],
    });
    expect(report).toContain('**Verdict: FAIL**');
    expect(report).toContain('TS2345');
    expect(report).toContain('console.error: boom');
  });
});

describe('pickDevCommand', () => {
  it('returns null for static sites', () => {
    const root = mkdtempSync(join(tmpdir(), 'pick-'));
    expect(pickDevCommand(root, 5300)).toBeNull();
  });

  it('pins the vite dev server to IPv4 so the readiness probe can reach it', () => {
    const root = mkdtempSync(join(tmpdir(), 'pick-'));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
    writeFileSync(join(root, 'vite.config.ts'), 'export default {};\n');
    const cmd = pickDevCommand(root, 5300);
    expect(cmd).toContain('--port 5300');
    expect(cmd).toContain('--host 127.0.0.1');
  });

  it('pins the next dev server to IPv4', () => {
    const root = mkdtempSync(join(tmpdir(), 'pick-'));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { dev: 'next dev' } }));
    writeFileSync(join(root, 'next.config.ts'), 'export default {};\n');
    const cmd = pickDevCommand(root, 5301);
    expect(cmd).toContain('-p 5301');
    expect(cmd).toContain('-H 127.0.0.1');
  });
});

describe('verifySite', () => {
  it('runs tsc/build/browser pipeline on a clean static site', async () => {
    const root = mkdtempSync(join(tmpdir(), 'verify-'));
    writeFileSync(join(root, 'index.html'), '<html><body><main><h1>ok</h1></main></body></html>');
    const result = await verifySite({ workspaceRoot: root, navigationTimeoutMs: 20_000 });
    expect(result.passed).toBe(true);
    expect(result.report).toContain('**Verdict: PASS**');
    if (!result.browserAvailable) {
      expect(result.report).toContain('UNAVAILABLE');
      expect(result.serverUrl).toBeNull();
    } else {
      expect(result.serverUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    }
  }, 60_000);

  it('fails when tsc fails and skips browser checks', async () => {
    const root = mkdtempSync(join(tmpdir(), 'verify-bad-'));
    writeFileSync(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, noEmit: true } }));
    writeFileSync(join(root, 'bad.ts'), 'const x: number = "not a number";\n');
    const result = await verifySite({ workspaceRoot: root, skipBuild: true });
    expect(result.passed).toBe(false);
    expect(result.tsc?.ok).toBe(false);
    expect(result.audits).toEqual([]);
  }, 60_000);
});
