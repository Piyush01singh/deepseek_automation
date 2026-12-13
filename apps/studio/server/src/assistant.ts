import { statSync } from 'node:fs';
import { createDeepSeekClientFromConfig, loadBrainConfig, type LiveClientHandle } from '@deepseek-automation/brain-deepseek';

// Reuse Chromium between requests, but always start an independent conversation.
let live: LiveClientHandle | undefined;
let savedAt = 0;
let idle: ReturnType<typeof setTimeout> | undefined;
let queue = Promise.resolve();

export async function closeAssistant() {
  clearTimeout(idle);
  const handle = live;
  live = undefined;
  await handle?.browser.close().catch(() => undefined);
}

export function ask(message: string): Promise<string> {
  const request = queue.then(async () => {
    clearTimeout(idle);
    const config = loadBrainConfig({ jitterEnabled: false });
    const stamp = statSync(config.authFile, { throwIfNoEntry: false })?.mtimeMs;
    try {
      if (!stamp) throw new Error('Sign in with the Login button first.');
      if (!live || live.page.isClosed() || stamp !== savedAt) {
        await closeAssistant();
        live = await createDeepSeekClientFromConfig(config);
        savedAt = stamp;
      }
      const { client } = live;
      const session = await client.createFreshSession();
      const result = await client.turn(session, message, { model: 'deepseek-v4-flash', thinkingEnabled: false });
      if (!result.content.trim()) throw new Error('DeepSeek returned an empty answer. Try again.');
      idle = setTimeout(() => void closeAssistant(), 180000);
      idle.unref();
      return result.content;
    } catch (error) {
      await closeAssistant();
      if (error instanceof Error && /authorization failed|missing token|signed out|401/i.test(error.message)) {
        throw new Error('DeepSeek session expired. Sign in with Login and retry.');
      }
      throw error;
    }
  });
  queue = request.then(() => undefined, () => undefined);
  return request;
}
