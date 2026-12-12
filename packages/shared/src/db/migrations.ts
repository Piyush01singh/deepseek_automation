export const SCHEMA_MIGRATIONS: string[] = [
  `
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    prompt TEXT NOT NULL,
    template TEXT NOT NULL,
    workspace_path TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'creating',
    active_phase TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    status TEXT NOT NULL DEFAULT 'queued',
    current_phase TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0,
    error_hash TEXT,
    started_at INTEGER,
    finished_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_runs_project ON runs(project_id);

  CREATE TABLE IF NOT EXISTS turns (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs(id),
    phase TEXT NOT NULL,
    model TEXT NOT NULL,
    thinking_enabled INTEGER NOT NULL DEFAULT 0,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    reasoning_text TEXT,
    raw_response TEXT,
    parsed_actions_json TEXT,
    checkpoint_commit TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_turns_run ON turns(run_id);

  CREATE TABLE IF NOT EXISTS verifications (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs(id),
    passed INTEGER NOT NULL DEFAULT 0,
    tsc_output TEXT,
    build_output TEXT,
    console_errors_json TEXT,
    page_errors_json TEXT,
    network_errors_json TEXT,
    layout_issues_json TEXT,
    aria_snapshot TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_verifications_run ON verifications(run_id);
  `,
];
