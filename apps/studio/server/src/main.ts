import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { ask, closeAssistant } from './assistant.js';
import { editFile, editFiles } from './file-edit.js';
import { resolve } from 'node:path';
import { openDatabase } from '@deepseek-automation/shared';
import { EventBus } from './bus.js';
import { ProjectRunner, defaultRunPipeline } from './runner.js';
import { PreviewManager } from './preview.js';
import { defaultBrainLogin, defaultBrainStatus } from './brain.js';
import { createStudioApp } from './app.js';

const PORT = Number(process.env.STUDIO_PORT ?? 4311);
const studioDir = resolve(process.env.STUDIO_DATA_DIR ?? 'data');
const db = openDatabase({ path: resolve(studioDir, 'studio.sqlite') });
const bus = new EventBus();
const runner = new ProjectRunner({ db, bus, runPipeline: defaultRunPipeline });
const previews = new PreviewManager();

const app = createStudioApp({
  ask, editFiles, editFile,
  db,
  bus,
  runner,
  previews,
  workspacesDir: resolve(studioDir, 'workspaces'),
  brainStatus: () => defaultBrainStatus(),
  brainLogin: defaultBrainLogin,
});

app.use('/*', serveStatic({ root: './apps/studio/web/dist' }));

const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: PORT }, (info) => {
  console.log(`studio backend listening on http://127.0.0.1:${info.port}`);
});

const shutdown = (): void => {
  void Promise.all([previews.stopAll(), closeAssistant()]).then(() => {
    server.close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
