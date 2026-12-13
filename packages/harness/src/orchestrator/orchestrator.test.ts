import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { BrainClient, BrainSession, TurnResult } from '@deepseek-automation/brain-deepseek';
import type { SseEvent } from '@deepseek-automation/shared';
import { runBuildPipeline } from './orchestrator.js';
import { extractManifest, extractSection, remainingManifest } from './manifest.js';
import { slugify, workspaceTree } from './scaffold.js';
import { Workspace } from '../tools/workspace.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const TEMPLATES_ROOT = join(REPO_ROOT, 'templates');

const PLAN = [
  '# Plan',
  '## Overview',
  'A tiny landing page for a tea shop.',
  '## Component File Manifest',
  '- index.html',
  '## Dependencies',
  'none',
].join('\n');

const BUILD_RESPONSE = [
  '<write_file path="index.html">',
  '<!doctype html><html><body><main><h1>Tea Shop</h1><p>Fine teas daily</p></main></body></html>',
  '</write_file>',
  '<phase_complete summary="landing page written" />',
].join('\n');

function makeScriptedBrain(script: string[]): { brain: BrainClient; messages: string[] } {
  let sessions = 0;
  let turns = 0;
  const messages: string[] = [];
  const brain: BrainClient = {
    createFreshSession: async (): Promise<BrainSession> => {
      sessions += 1;
      return { chatSessionId: `session-${sessions}`, parentMessageId: null };
    },
    continueSession: (chatSessionId: string, parentMessageId: string): BrainSession => ({ chatSessionId, parentMessageId }),
    turn: async (session, message): Promise<TurnResult> => {
      messages.push(message);
      const content = script[Math.min(turns, script.length - 1)] ?? '';
      turns += 1;
      return {
        chatSessionId: session.chatSessionId,
        parentMessageId: 'parent-1',
        content,
        reasoning: 'thinking about it',
        promptTokens: 100,
        outputTokens: 50,
        model: 'deepseek-v4-pro',
        thinkingEnabled: true,
      };
    },
  };
  return { brain, messages };
}

function tempOut(): string {
  return mkdtempSync(join(tmpdir(), 'orch-'));
}

describe('manifest helpers', () => {
  it('extracts manifest paths and sections from the plan', () => {
    expect(extractManifest(PLAN)).toEqual(['index.html']);
    expect(extractSection(PLAN, 'Overview')).toContain('tea shop');
    const ws = new Workspace(process.cwd());
    expect(remainingManifest(PLAN, ws).length).toBeGreaterThanOrEqual(0);
  });

  it('detects which manifest files are missing on a workspace', () => {
    const root = mkdtempSync(join(tmpdir(), 'manifest-'));
    try {
      const ws = new Workspace(root);
      ws.writeFile('index.html', '<html></html>');
      expect(remainingManifest(PLAN, ws)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('scaffold helpers', () => {
  it('slugifies prompts and lists workspace files', async () => {
    expect(slugify('Build a Tea Shop!! (v2)')).toBe('build-a-tea-shop-v2');
    const tree = await workspaceTree(TEMPLATES_ROOT + '/static-html');
    expect(tree).toContain('index.html');
  });
});

describe('runBuildPipeline (mock brain, static-html template)', () => {
  const created: string[] = [];

  afterAll(() => {
    for (const dir of created) rmSync(dir, { recursive: true, force: true });
  });

  it('runs PLAN -> SCAFFOLD -> BUILD -> VERIFY to completion', async () => {
    const { brain, messages } = makeScriptedBrain([PLAN, BUILD_RESPONSE]);
    const out = tempOut();
    created.push(out);
    const events: SseEvent[] = [];

    const result = await runBuildPipeline({
      prompt: 'a landing page for a tea shop',
      template: 'static-html',
      outDir: out,
      brain,
      templatesRoot: TEMPLATES_ROOT,
      skipInstall: true,
      skipBrowser: true,
      onEvent: (event) => events.push(event),
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe('completed');
    expect(result.healLoops).toBe(0);
    expect(existsSync(join(out, 'PLAN.md'))).toBe(true);
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain('Tea Shop');
    expect(messages.length).toBe(2);
    expect(messages[0]).toContain('planning phase');
    expect(messages[1]).toContain('BUILD phase');

    const phasesStarted = events.filter((e) => e.type === 'phase_started').map((e) => (e as { phase: string }).phase);
    expect(phasesStarted).toEqual(['PLAN', 'SCAFFOLD', 'BUILD']);
    expect(events.some((e) => e.type === 'verification' && e.passed === true)).toBe(true);
    expect(events.some((e) => e.type === 'run_status' && e.status === 'completed')).toBe(true);
    expect(events.filter((e) => e.type === 'checkpoint').length).toBeGreaterThanOrEqual(2);
  }, 30_000);

  it('supports dry-run (plan only, no scaffold)', async () => {
    const { brain } = makeScriptedBrain([PLAN]);
    const out = tempOut();
    created.push(out);

    const result = await runBuildPipeline({
      prompt: 'a portfolio site',
      template: 'static-html',
      outDir: out,
      brain,
      templatesRoot: TEMPLATES_ROOT,
      skipBrowser: true,
      dryRun: true,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe('completed');
    expect(existsSync(join(out, 'PLAN.md'))).toBe(true);
    expect(existsSync(join(out, 'package.json'))).toBe(false);
  }, 30_000);

  it('keeps prior changes when a follow-up edits other files', async () => {
    const out = tempOut();
    created.push(out);
    const ws = new Workspace(out);
    ws.writeFile('index.html', '<main>Keep this</main>');
    ws.writeFile('PLAN.md', PLAN);
    const edit = '<write_file path="theme.css">body { color: red; }</write_file><phase_complete summary="styled" />';
    const { brain, messages } = makeScriptedBrain([edit]);
    const result = await runBuildPipeline({ prompt: 'add theme.css', template: 'static-html', outDir: out,
      brain, followUp: true, skipBrowser: true, skipInstall: true });
    expect(result.ok).toBe(true);
    expect(ws.readFile('index.html')).toContain('Keep this');
    expect(ws.readFile('theme.css')).toContain('red');
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('Keep this');
  });
});
