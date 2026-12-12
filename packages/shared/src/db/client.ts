import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';
import { SCHEMA_MIGRATIONS } from './migrations.js';

export type Db = BetterSQLite3Database<typeof schema>;

export interface OpenDatabaseOptions {
  path?: string;
}

export const DEFAULT_DB_PATH = resolve(process.cwd(), 'data/studio.sqlite');

export function openDatabase(options: OpenDatabaseOptions = {}): Db {
  const path = options.path ?? DEFAULT_DB_PATH;
  mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite, { schema });
  migrateDatabase(sqlite);
  return db;
}

export function closeDatabase(db: Db): void {
  (db as unknown as { $client: { close(): void } }).$client.close();
}

export function migrateDatabase(sqlite: Database.Database): void {
  sqlite.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  const applied = new Set(
    sqlite.prepare('SELECT version FROM schema_migrations').all().map((row) => (row as { version: number }).version),
  );
  SCHEMA_MIGRATIONS.forEach((migration, index) => {
    const version = index + 1;
    if (applied.has(version)) return;
    sqlite.transaction(() => {
      sqlite.exec(migration);
      sqlite.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(version, Date.now());
    })();
  });
}

export { schema };
