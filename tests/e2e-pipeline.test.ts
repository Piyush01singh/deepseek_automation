import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { BrainClient, BrainSession, TurnResult } from '../packages/brain-deepseek/src/client/client.js';
import type { SseEvent } from '../packages/shared/src/events.js';
import { runBuildPipeline } from '../packages/harness/src/orchestrator/orchestrator.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATES_ROOT = join(REPO_ROOT, 'templates');

const PLAN = [
  '# Plan',
  '## Overview',
  'A one-page site with a working calculator module.',
  '## Component File Manifest',
  '- index.html',
  '- src/math.ts',
  '## Dependencies',
  'none',
].join('\n');

const BROKEN_BUILD = [
  '<write_file path="tsconfig.json">',
  JSON.stringify({ compilerOptions: { strict: true, noEmit: true } }, null, 2),
  '</write_file>',
  '<write_file path="src/math.ts">',
  'export const broken: number = "not a number";',
  '</write_file>',
  '<phase_complete summary="wrote the math module" />',
].join('\n');

const FIXED_BUILD = [
  '<patch_file path="src/math.ts">',
  '<<<<<<< SEARCH',
  'export const broken: number = "not a number";',
  '=======',
  'export const broken: number = 42;',
  '>>>>>>> REPLACE',
  '</patch_file>',
  '<phase_complete summary="fixed the type error" />',
].join('\n');

interface MockBrainOptions {
  buildResponses: string[];
  healResponse: string;
  healResponses?: string[];
}

function makeMockBrain(options: MockBrainOptions): { brain: BrainClient; messages: string[] } {
  let sessions = 0;
  const messages: string[] = [];
  let buildTurn = 0;
  let healTurn = 0;
  const brain: BrainClient = {
    createFreshSession: async (): Promise<BrainSession> => {
      sessions += 1;
      return { chatSessionId: `session-${sessions}`, parentMessageId: null };
    },
    continueSession: (chatSessionId: string, parentMessageId: string): BrainSession => ({ chatSessionId, parentMessageId }),
    turn: async (session, message): Promise<TurnResult> => {
      messages.push(message);
      let content: string;
      if (message.includes('planning phase')) {
        content = PLAN;
      } else if (message.includes('HEAL phase')) {
        const list = options.healResponses ?? [options.healResponse];
        content = list[Math.min(healTurn, list.length - 1)];
        healTurn += 1;
      } else {
        content = options.buildResponses[Math.min(buildTurn, options.buildResponses.length - 1)];
        buildTurn += 1;
      }
      return {
        chatSessionId: session.chatSessionId,
        parentMessageId: `parent-${messages.length}`,
        content,
        reasoning: message.includes('HEAL phase') ? 'analyzing the verification report' : '',
        promptTokens: 120,
        outputTokens: 80,
        model: message.includes('HEAL phase') || message.includes('planning phase') ? 'deepseek-v4-pro' : 'deepseek-v4-flash',
        thinkingEnabled: true,
      };
    },
  };
  return { brain, messages };
}

const created: string[] = [];
afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

function tempOut(): string {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-'));
  created.push(dir);
  return dir;
}

async function collectEvents(brain: BrainClient, out: string): Promise<{ result: Awaited<ReturnType<typeof runBuildPipeline>>; events: SseEvent[] }> {
  const events: SseEvent[] = [];
  const result = await runBuildPipeline({
    prompt: 'a one-page site with a calculator',
    template: 'static-html',
    outDir: out,
    brain,
    templatesRoot: TEMPLATES_ROOT,
    skipInstall: true,
    skipBrowser: true,
    onEvent: (event) => events.push(event),
  });
  return { result, events };
}

describe('end-to-end mocked website generation pipeline', () => {
  it('plans, scaffolds, fails verification on a broken build, self-heals, and passes', async () => {
    const { brain, messages } = makeMockBrain({
      buildResponses: [BROKEN_BUILD],
      healResponse: FIXED_BUILD,
    });
    const out = tempOut();
    const { result, events } = await collectEvents(brain, out);

    expect(result.status).toBe('completed');
    expect(result.ok).toBe(true);
    expect(result.healLoops).toBe(1);
    expect(readFileSync(join(out, 'PLAN.md'), 'utf8')).toContain('calculator');
    expect(readFileSync(join(out, 'src/math.ts'), 'utf8')).toContain('42');

    const phases = events.filter((e) => e.type === 'phase_started').map((e) => e.phase);
    expect(phases).toContain('PLAN');
    expect(phases).toContain('SCAFFOLD');
    expect(phases).toContain('BUILD');
    expect(phases).toContain('HEAL');

    const failedVerification = events.find((e) => e.type === 'verification' && e.passed === false);
    expect(failedVerification).toBeTruthy();
    expect((failedVerification as { report: string }).report).toContain('Verdict: FAIL');
    const passedVerification = events.find((e) => e.type === 'verification' && e.passed === true);
    expect(passedVerification).toBeTruthy();
    expect(events.some((e) => e.type === 'run_status' && e.status === 'completed')).toBe(true);

    expect(messages.some((m) => m.includes('HEAL phase'))).toBe(true);
    expect(messages.some((m) => m.includes('Verification FAILED'))).toBe(true);
  }, 60_000);

  it('breaks the heal loop when errors repeat: rolls back and ends in NEEDS_USER_INPUT', async () => {
    const { brain } = makeMockBrain({
      buildResponses: [BROKEN_BUILD],
      healResponse: BROKEN_BUILD,
    });
    const out = tempOut();
    const { result, events } = await collectEvents(brain, out);

    expect(result.status).toBe('needs_user_input');
    expect(result.ok).toBe(false);
    expect(result.healLoops).toBe(3);
    expect(events.some((e) => e.type === 'tool_log' && e.message?.includes('identical error hash'))).toBe(true);
    expect(events.some((e) => e.type === 'error')).toBe(true);
    expect(events.some((e) => e.type === 'run_status' && e.status === 'needs_user_input')).toBe(true);
  }, 90_000);

  it('supports a clean dry-run that only produces PLAN.md', async () => {
    const { brain } = makeMockBrain({ buildResponses: [], healResponse: '' });
    const out = tempOut();
    const events: SseEvent[] = [];
    const result = await runBuildPipeline({
      prompt: 'a one-page site with a calculator',
      template: 'static-html',
      outDir: out,
      brain,
      templatesRoot: TEMPLATES_ROOT,
      skipBrowser: true,
      dryRun: true,
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe('completed');
    expect(result.ok).toBe(true);
    expect(readFileSync(join(out, 'PLAN.md'), 'utf8')).toContain('calculator');
    expect(existsSync(join(out, 'index.html'))).toBe(false);
    expect(events.some((e) => e.type === 'file_changed' && e.path === 'PLAN.md')).toBe(true);
  });
});
