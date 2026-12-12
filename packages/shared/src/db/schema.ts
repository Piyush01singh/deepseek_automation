import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  prompt: text('prompt').notNull(),
  template: text('template').notNull(),
  workspacePath: text('workspace_path').notNull(),
  status: text('status').notNull().default('creating'),
  activePhase: text('active_phase'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const runs = sqliteTable('runs', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull(),
  status: text('status').notNull().default('queued'),
  currentPhase: text('current_phase'),
  retryCount: integer('retry_count').notNull().default(0),
  errorHash: text('error_hash'),
  startedAt: integer('started_at'),
  finishedAt: integer('finished_at'),
});

export const turns = sqliteTable('turns', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull(),
  phase: text('phase').notNull(),
  model: text('model').notNull(),
  thinkingEnabled: integer('thinking_enabled').notNull().default(0),
  promptTokens: integer('prompt_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  reasoningText: text('reasoning_text'),
  rawResponse: text('raw_response'),
  parsedActionsJson: text('parsed_actions_json'),
  checkpointCommit: text('checkpoint_commit'),
  createdAt: integer('created_at').notNull(),
});

export const verifications = sqliteTable('verifications', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull(),
  passed: integer('passed', { mode: 'boolean' }).notNull().default(false),
  tscOutput: text('tsc_output'),
  buildOutput: text('build_output'),
  consoleErrorsJson: text('console_errors_json'),
  pageErrorsJson: text('page_errors_json'),
  networkErrorsJson: text('network_errors_json'),
  layoutIssuesJson: text('layout_issues_json'),
  ariaSnapshot: text('aria_snapshot'),
  createdAt: integer('created_at').notNull(),
});

export type ProjectRow = typeof projects.$inferSelect;
export type NewProjectRow = typeof projects.$inferInsert;
export type RunRow = typeof runs.$inferSelect;
export type NewRunRow = typeof runs.$inferInsert;
export type TurnRow = typeof turns.$inferSelect;
export type NewTurnRow = typeof turns.$inferInsert;
export type VerificationRow = typeof verifications.$inferSelect;
export type NewVerificationRow = typeof verifications.$inferInsert;
