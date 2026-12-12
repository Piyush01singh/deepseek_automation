import { chromium, type Browser } from 'playwright';

export interface ViewportSpec {
  name: 'desktop' | 'mobile';
  width: number;
  height: number;
}

export const VIEWPORTS: ViewportSpec[] = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
];

export interface AuditIssue {
  kind: string;
  detail: string;
}

export interface AuditResult {
  viewport: ViewportSpec;
  url: string;
  consoleErrors: AuditIssue[];
  pageErrors: AuditIssue[];
  networkErrors: AuditIssue[];
  layoutIssues: AuditIssue[];
  ariaSnapshot: string;
}

const MAX_ARIA_LINES = 120;

function compactAria(raw: string): string {
  const lines = raw.split('\n');
  if (lines.length <= MAX_ARIA_LINES) return raw;
  return [...lines.slice(0, MAX_ARIA_LINES), `... [${lines.length - MAX_ARIA_LINES} more aria lines trimmed]`].join('\n');
}

export async function auditUrl(
  url: string,
  viewport: ViewportSpec,
  options: { browser?: Browser; navigationTimeoutMs?: number } = {},
): Promise<AuditResult> {
  const ownsBrowser = !options.browser;
  const browser = options.browser ?? (await chromium.launch({ headless: true }));
  try {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    const consoleErrors: AuditIssue[] = [];
    const pageErrors: AuditIssue[] = [];
    const networkErrors: AuditIssue[] = [];

    page.on('console', (message) => {
      if (message.type() === 'error') {
        consoleErrors.push({ kind: 'console.error', detail: message.text().slice(0, 500) });
      }
    });
    page.on('pageerror', (error) => {
      pageErrors.push({ kind: 'pageerror', detail: String(error).slice(0, 500) });
    });
    page.on('response', (response) => {
      if (response.status() >= 400) {
        networkErrors.push({ kind: 'http_error', detail: `${response.status()} ${response.url().slice(0, 300)}` });
      }
    });
    page.on('requestfailed', (request) => {
      const failure = request.failure()?.errorText ?? 'unknown';
      if (/ERR_ABORTED/i.test(failure)) return;
      networkErrors.push({ kind: 'request_failed', detail: `${failure} ${request.url().slice(0, 300)}` });
    });

    try {
      await page.goto(url, { waitUntil: 'networkidle', timeout: options.navigationTimeoutMs ?? 30_000 });
    } catch {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => undefined);
    }
    await page.waitForTimeout(600);

    const layoutIssues = await page.evaluate(() => {
      const issues: Array<{ kind: string; detail: string }> = [];
      const doc = document.documentElement;
      if (doc.scrollWidth > window.innerWidth + 2) {
        issues.push({
          kind: 'horizontal_overflow',
          detail: `scrollWidth ${doc.scrollWidth} exceeds viewport ${window.innerWidth}`,
        });
      }
      const images = Array.from(document.querySelectorAll('img'));
      for (const img of images) {
        if (img.complete && img.naturalWidth === 0) {
          issues.push({ kind: 'broken_image', detail: (img as HTMLImageElement).src.slice(0, 200) });
        }
      }
      const root = document.querySelector('#root');
      if (root && root.textContent?.trim().length === 0) {
        issues.push({ kind: 'empty_mount', detail: '#root has no rendered text content' });
      }
      const bodyText = document.body?.innerText?.trim().length ?? 0;
      if (bodyText === 0) {
        issues.push({ kind: 'empty_page', detail: 'body has zero visible text' });
      }
      const sections = document.querySelectorAll('main section, main > div, section');
      sections.forEach((section, index) => {
        const style = window.getComputedStyle(section);
        if (style.display === 'none' || style.visibility === 'hidden') return;
        const height = section.getBoundingClientRect().height;
        if (height < 2) {
          issues.push({ kind: 'zero_height_section', detail: `visible section #${index} has height ${height}` });
        }
      });
      return issues;
    });

    const ariaRaw = await page.locator('body').ariaSnapshot().catch(() => '');
    await context.close();
    return {
      viewport,
      url,
      consoleErrors,
      pageErrors,
      networkErrors,
      layoutIssues,
      ariaSnapshot: compactAria(ariaRaw),
    };
  } finally {
    if (ownsBrowser) await browser.close().catch(() => undefined);
  }
}

let browserProbe: boolean | null = null;

export async function isBrowserAvailable(): Promise<boolean> {
  if (browserProbe !== null) return browserProbe;
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close().catch(() => undefined);
    browserProbe = true;
  } catch {
    browserProbe = false;
  }
  return browserProbe;
}

export async function auditAllViewports(
  url: string,
  options: { navigationTimeoutMs?: number } = {},
): Promise<AuditResult[]> {
  const browser = await chromium.launch({ headless: true });
  try {
    const results: AuditResult[] = [];
    for (const viewport of VIEWPORTS) {
      results.push(await auditUrl(url, viewport, { browser, ...options }));
    }
    return results;
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export function auditHasErrors(audit: AuditResult): boolean {
  return (
    audit.consoleErrors.length > 0 ||
    audit.pageErrors.length > 0 ||
    audit.networkErrors.length > 0 ||
    audit.layoutIssues.length > 0
  );
}
