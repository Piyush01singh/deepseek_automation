#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { createDeepSeekClientFromConfig, loadBrainConfig } from '@deepseek-automation/brain-deepseek';
import { isTemplateName, runBuildPipeline } from './index.js';

interface CliArgs {
  prompt: string;
  template: string;
  out: string;
  dryRun: boolean;
  skipInstall: boolean;
  noBrowser: boolean;
  useDb: boolean;
}

function parseCli(): CliArgs {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      template: { type: 'string', default: 'vite-react-tailwind' },
      out: { type: 'string', default: '' },
      'dry-run': { type: 'boolean', default: false },
      'skip-install': { type: 'boolean', default: false },
      'no-browser': { type: 'boolean', default: false },
      db: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help || positionals.length === 0) {
    printUsageAndExit();
  }
  const prompt = positionals.join(' ');
  const template = values.template ?? 'vite-react-tailwind';
  if (!isTemplateName(template)) {
    console.error(`unknown template "${template}" (expected vite-react-tailwind | nextjs-tailwind | static-html)`);
    process.exit(2);
  }
  const slug = prompt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return {
    prompt,
    template,
    out: values.out || `./workspaces/${slug || 'site'}`,
    dryRun: values['dry-run'] ?? false,
    skipInstall: values['skip-install'] ?? false,
    noBrowser: values['no-browser'] ?? false,
    useDb: values.db ?? false,
  };
}

function printUsageAndExit(): never {
  console.log(`Usage: pnpm build-site "<website prompt>" [options]

Options:
  --template <name>   vite-react-tailwind | nextjs-tailwind | static-html (default: vite-react-tailwind)
  --out <dir>         workspace output directory (default: ./workspaces/<slug>)
  --dry-run           run only the PLAN phase
  --skip-install      do not run pnpm install after scaffolding
  --no-browser        skip Playwright browser audits (tsc/build gates still run)
  --db                persist run/turns/verifications to data/studio.sqlite
  --help              show this help`);
  process.exit(0);
}

async function main(): Promise<void> {
  const args = parseCli();
  console.log(`build-site: template=${args.template} out=${args.out}${args.dryRun ? ' (dry-run)' : ''}`);

  let db: import('@deepseek-automation/shared').Db | undefined;
  if (args.useDb) {
    const { openDatabase } = await import('@deepseek-automation/shared');
    db = openDatabase();
  }

  console.log('launching DeepSeek web session...');
  const config = loadBrainConfig({});
  const handle = await createDeepSeekClientFromConfig(config);

  try {
    const result = await runBuildPipeline({
      prompt: args.prompt,
      template: args.template,
      outDir: args.out,
      brain: handle.client,
      dryRun: args.dryRun,
      skipInstall: args.skipInstall,
      skipBrowser: args.noBrowser,
      db,
      onEvent: (event) => printEvent(event),
    });
    console.log(`\n=== RESULT: ${result.status.toUpperCase()} ===`);
    console.log(`workspace: ${result.workspacePath}`);
    console.log(`heal loops: ${result.healLoops}`);
    if (result.planPath) console.log(`plan: ${result.planPath}`);
    if (result.error) console.log(`error: ${result.error}`);
    if (result.verification) console.log(`verification: ${result.verification.passed ? 'PASS' : 'FAIL'}`);
    process.exitCode = result.ok ? 0 : 1;
  } finally {
    await handle.browser.close().catch(() => undefined);
  }
}

function printEvent(event: import('@deepseek-automation/shared').SseEvent): void {
  switch (event.type) {
    case 'phase_started':
      console.log(`\n=== ${event.phase} ===`);
      break;
    case 'phase_finished':
      console.log(`--- ${event.phase} ${event.ok ? 'OK' : 'FAILED'}: ${event.summary ?? ''}`);
      break;
    case 'reasoning_chunk':
      process.stdout.write(`\u001b[2m${event.text}\u001b[0m`);
      break;
    case 'content_chunk':
      process.stdout.write(event.text);
      break;
    case 'file_changed':
      console.log(`[${event.op}] ${event.path}`);
      break;
    case 'tool_log':
      console.log(`${event.level === 'error' ? '!' : '>'} ${event.message.split('\n')[0]}`);
      break;
    case 'checkpoint':
      console.log(`[checkpoint] ${event.label} -> ${event.commit.slice(0, 8)}`);
      break;
    case 'verification':
      console.log(event.report);
      break;
    case 'run_status':
      console.log(`[run] ${event.status}${event.message ? `: ${event.message}` : ''}`);
      break;
    case 'error':
      console.error(`[error] ${event.message}`);
      break;
    case 'turn_finished':
      console.log(`(turn done: ${event.model}, ${event.promptTokens} in / ${event.outputTokens} out)`);
      break;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
