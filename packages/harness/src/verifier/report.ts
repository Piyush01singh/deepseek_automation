import type { AuditResult, ViewportSpec } from './audit.js';
import { auditHasErrors } from './audit.js';

export interface VerificationReportInput {
  tsc: { ok: boolean; output: string } | null;
  build: { ok: boolean; output: string } | null;
  audits: AuditResult[];
  browserAvailable?: boolean;
}

function section(title: string, lines: string[]): string {
  if (lines.length === 0) return `- **${title}**: OK`;
  return ['- **' + title + '**: FAIL', ...lines.map((line) => '  - ' + line)].join('\n');
}

function auditLines(audit: AuditResult): string[] {
  const lines: string[] = [];
  for (const error of audit.pageErrors) lines.push('[' + audit.viewport.name + '] pageerror: ' + error.detail);
  for (const error of audit.consoleErrors) lines.push('[' + audit.viewport.name + '] console.error: ' + error.detail);
  for (const error of audit.networkErrors) lines.push('[' + audit.viewport.name + '] network: ' + error.detail);
  for (const issue of audit.layoutIssues) lines.push('[' + audit.viewport.name + '] layout: ' + issue.kind + ' - ' + issue.detail);
  return lines;
}

function tailLines(output: string, max: number): string[] {
  const lines = output.split('\n').filter((line) => line.trim().length > 0);
  if (lines.length <= max) return lines;
  return ['... (' + (lines.length - max) + ' earlier lines omitted)', ...lines.slice(-max)];
}

function viewportLabel(viewport: ViewportSpec): string {
  return viewport.name + ' (' + viewport.width + 'x' + viewport.height + ')';
}

export function formatVerificationReport(input: VerificationReportInput): string {
  const parts: string[] = [];
  const passed = (input.tsc?.ok ?? true) && (input.build?.ok ?? true) && input.audits.filter(auditHasErrors).length === 0;
  parts.push('**Verdict: ' + (passed ? 'PASS' : 'FAIL') + '**');
  parts.push('# Verification Report');
  parts.push(section('TypeScript (tsc --noEmit)', input.tsc && !input.tsc.ok ? tailLines(input.tsc.output, 15) : []));
  parts.push(section('Production build', input.build && !input.build.ok ? tailLines(input.build.output, 15) : []));

  if (input.browserAvailable === false) {
    parts.push('- **Runtime audits (desktop + mobile)**: UNAVAILABLE (headless Chromium could not be launched in this environment; tsc and build gates still apply)');
  }

  const failingAudits = input.audits.filter(auditHasErrors);
  if (failingAudits.length === 0) {
    parts.push('- **Runtime audits (desktop + mobile)**: OK');
  } else {
    parts.push('- **Runtime audits (desktop + mobile)**: FAIL');
    for (const audit of failingAudits) {
      parts.push(auditLines(audit).map((line) => '  - ' + line).join('\n'));
    }
  }

  const ariaByViewport = input.audits
    .map((audit) => '### ARIA snapshot - ' + viewportLabel(audit.viewport) + '\n```\n' + (audit.ariaSnapshot || '(empty)') + '\n```')
    .join('\n\n');
  parts.push(ariaByViewport);

  return parts.join('\n\n');
}
