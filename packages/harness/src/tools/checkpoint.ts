import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { simpleGit, type SimpleGit, type LogResult } from 'simple-git';

export interface Checkpoint {
  hash: string;
  message: string;
  date: string;
}

export class CheckpointError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CheckpointError';
  }
}

export class CheckpointManager {
  private git: SimpleGit;

  constructor(private readonly root: string) {
    this.git = simpleGit({ baseDir: root });
  }

  async ensureRepo(): Promise<void> {
    if (!existsSync(join(this.root, '.git'))) {
      await this.git.init(['--initial-branch=main']);
      await this.configureIdentity();
    }
    if (!existsSync(join(this.root, '.gitignore'))) {
      writeFileSync(join(this.root, '.gitignore'), 'node_modules/\ndist/\n.next/\n.env\n');
    }
  }

  private async configureIdentity(): Promise<void> {
    await this.git.addConfig('user.name', 'DeepSeek Harness');
    await this.git.addConfig('user.email', 'harness@deepseek-automation.local');
  }

  async checkpoint(label: string): Promise<string> {
    await this.ensureRepo();
    const status = await this.git.status();
    const hasChanges =
      status.files.length > 0 || (await this.git.raw(['rev-parse', '--verify', 'HEAD']).catch(() => '')) === '';
    if (!hasChanges) {
      return (await this.currentHead()) ?? '';
    }
    await this.git.add('-A');
    const commitResult = await this.git.commit(`checkpoint: ${label}`);
    return commitResult.commit;
  }

  async currentHead(): Promise<string | null> {
    try {
      const result = await this.git.raw(['rev-parse', 'HEAD']);
      const hash = result.trim();
      return hash.length > 0 ? hash : null;
    } catch {
      return null;
    }
  }

  async rollbackTo(hash: string): Promise<void> {
    const valid = new RegExp(/^[0-9a-fA-F]{7,40}$/).test(hash);
    if (!valid) throw new CheckpointError(`invalid commit hash: ${hash}`);
    if (!existsSync(join(this.root, '.git'))) throw new CheckpointError(`unknown commit: ${hash}`);
    const exists = await this.git.raw(['cat-file', '-t', hash]).catch(() => '');
    if (exists.trim() !== 'commit') throw new CheckpointError(`unknown commit: ${hash}`);
    await this.git.reset(['--hard', hash]);
    await this.git.clean(['f', 'd']);
  }

  async listCheckpoints(limit = 50): Promise<Checkpoint[]> {
    if (!existsSync(join(this.root, '.git'))) return [];
    try {
      const log: LogResult = await this.git.log({ maxCount: limit });
      return log.all.map((entry) => ({
        hash: entry.hash,
        message: entry.message,
        date: entry.date,
      }));
    } catch {
      return [];
    }
  }

  async diffStat(fromHash: string, toHash?: string): Promise<string> {
    const target = toHash ?? 'HEAD';
    try {
      return await this.git.diffSummary([fromHash, target]).then((r) => `${r.files.length} files changed`);
    } catch {
      return 'diff unavailable';
    }
  }
}
