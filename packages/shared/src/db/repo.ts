import { desc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Db } from './client.js';
import * as schema from './schema.js';
import type {
  NewTurnRow,
  NewVerificationRow,
  ProjectRow,
  RunRow,
  TurnRow,
  VerificationRow,
} from './schema.js';

export interface CreateProjectInput {
  name: string;
  prompt: string;
  template: string;
  workspacePath: string;
}

export function createProject(db: Db, input: CreateProjectInput): ProjectRow {
  const now = Date.now();
  const row: ProjectRow = {
    id: randomUUID(),
    name: input.name,
    prompt: input.prompt,
    template: input.template,
    workspacePath: input.workspacePath,
    status: 'creating',
    activePhase: null,
    createdAt: now,
    updatedAt: now,
  };
  db.insert(schema.projects).values(row).run();
  return row;
}

export function getProject(db: Db, id: string): ProjectRow | undefined {
  return db.select().from(schema.projects).where(eq(schema.projects.id, id)).get();
}

export function listProjects(db: Db): ProjectRow[] {
  return db.select().from(schema.projects).orderBy(desc(schema.projects.createdAt)).all();
}

export function updateProject(
  db: Db,
  id: string,
  patch: Partial<Pick<ProjectRow, 'name' | 'prompt' | 'template' | 'workspacePath' | 'status' | 'activePhase'>>,
): ProjectRow | undefined {
  db.update(schema.projects)
    .set({ ...patch, updatedAt: Date.now() })
    .where(eq(schema.projects.id, id))
    .run();
  return getProject(db, id);
}

export function createRun(db: Db, projectId: string): RunRow {
  const row: RunRow = {
    id: randomUUID(),
    projectId,
    status: 'queued',
    currentPhase: null,
    retryCount: 0,
    errorHash: null,
    startedAt: null,
    finishedAt: null,
  };
  db.insert(schema.runs).values(row).run();
  return row;
}

export function getRun(db: Db, id: string): RunRow | undefined {
  return db.select().from(schema.runs).where(eq(schema.runs.id, id)).get();
}

export function getLatestRunForProject(db: Db, projectId: string): RunRow | undefined {
  return db
    .select()
    .from(schema.runs)
    .where(eq(schema.runs.projectId, projectId))
    .orderBy(desc(schema.runs.startedAt))
    .get();
}

export function updateRun(db: Db, id: string, patch: Partial<Omit<RunRow, 'id' | 'projectId'>>): RunRow | undefined {
  db.update(schema.runs).set(patch).where(eq(schema.runs.id, id)).run();
  return getRun(db, id);
}

export function createTurn(db: Db, input: Omit<NewTurnRow, 'id' | 'createdAt'>): TurnRow {
  const row: TurnRow = {
    id: randomUUID(),
    runId: input.runId,
    phase: input.phase,
    model: input.model,
    thinkingEnabled: input.thinkingEnabled ?? 0,
    promptTokens: input.promptTokens ?? 0,
    outputTokens: input.outputTokens ?? 0,
    reasoningText: input.reasoningText ?? null,
    rawResponse: input.rawResponse ?? null,
    parsedActionsJson: input.parsedActionsJson ?? null,
    checkpointCommit: input.checkpointCommit ?? null,
    createdAt: Date.now(),
  };
  db.insert(schema.turns).values(row).run();
  return row;
}

export function listTurnsForRun(db: Db, runId: string): TurnRow[] {
  return db.select().from(schema.turns).where(eq(schema.turns.runId, runId)).all();
}

export function createVerification(db: Db, input: Omit<NewVerificationRow, 'id' | 'createdAt'>): VerificationRow {
  const row: VerificationRow = {
    id: randomUUID(),
    runId: input.runId,
    passed: input.passed ?? false,
    tscOutput: input.tscOutput ?? null,
    buildOutput: input.buildOutput ?? null,
    consoleErrorsJson: input.consoleErrorsJson ?? null,
    pageErrorsJson: input.pageErrorsJson ?? null,
    networkErrorsJson: input.networkErrorsJson ?? null,
    layoutIssuesJson: input.layoutIssuesJson ?? null,
    ariaSnapshot: input.ariaSnapshot ?? null,
    createdAt: Date.now(),
  };
  db.insert(schema.verifications).values(row).run();
  return row;
}

export function listVerificationsForRun(db: Db, runId: string): VerificationRow[] {
  return db.select().from(schema.verifications).where(eq(schema.verifications.runId, runId)).all();
}
