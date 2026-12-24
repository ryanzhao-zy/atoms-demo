import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActionAnalyticsResult,
  ActionAnalyticsRow,
  AddMessageInput,
  AddRunInput,
  AddVersionInput,
  AnalyticsEventInput,
  AppendRunEventInput,
  ApplyCreditEntryInput,
  ApplyCreditEntryResult,
  CasExpectation,
  ClaimJobInput,
  CreatePlanInput,
  CreateProjectInput,
  EnqueueJobInput,
  IdempotencyRecord,
  QuotaResult,
  Store,
  UpdatePlanPatch,
  UpdateProjectPatch,
} from './types.ts';
import { dayKey } from './types.ts';
import type {
  AgentId,
  AnalyticsEventDTO,
  CreditLedgerDTO,
  CreditLedgerType,
  JobDTO,
  JobStatus,
  MessageDTO,
  MessageKind,
  MessageRole,
  Plan,
  PlanDTO,
  PlanStatus,
  ProjectDTO,
  ProjectStatus,
  PublishMode,
  RunDTO,
  RunEventDTO,
  RunKind,
  RunStatus,
  ToolName,
  VersionDTO,
  VersionKind,
  VersionMetaDTO,
  VersionVerification,
} from '../types.ts';

export type SqliteDb = DatabaseSync;
export const MIGRATION_VERSION = '006_server_verify';

const FRESH_SCHEMA = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  owner TEXT NOT NULL,
  is_seed INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  initial_prompt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ready',
  current_version_id TEXT,
  active_run_id TEXT,
  publish_mode TEXT NOT NULL DEFAULT 'latest',
  published_version_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  content_json TEXT NOT NULL,
  edited_by_user INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  approved_at INTEGER,
  expires_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_plans_project_version ON plans(project_id, version);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  role TEXT NOT NULL,
  kind TEXT NOT NULL,
  content TEXT NOT NULL,
  version_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_project ON messages(project_id, created_at);
CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  kind TEXT NOT NULL,
  html TEXT NOT NULL,
  files_json TEXT,
  verify_json TEXT,
  summary TEXT NOT NULL DEFAULT '',
  plan_json TEXT,
  model TEXT NOT NULL DEFAULT '',
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  parent_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_versions_project ON versions(project_id, number);
CREATE UNIQUE INDEX IF NOT EXISTS idx_versions_project_number ON versions(project_id, number);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  agent TEXT,
  tool TEXT,
  status TEXT NOT NULL,
  model TEXT,
  prompt_version TEXT NOT NULL DEFAULT '',
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  cost_est REAL NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  ttft_ms INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  meta_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_project ON runs(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_runs_run ON runs(run_id);
CREATE TABLE IF NOT EXISTS quotas (
  owner TEXT NOT NULL,
  day TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  limit_value INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner, day)
);
CREATE TABLE IF NOT EXISTS idempotency_keys (
  owner TEXT NOT NULL,
  key TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  resource_id TEXT,
  response_status INTEGER NOT NULL DEFAULT 200,
  response_body TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (owner, key)
);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 2,
  available_at INTEGER NOT NULL,
  lease_expires_at INTEGER,
  worker_id TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_claim ON jobs(status, available_at, created_at);
CREATE INDEX IF NOT EXISTS idx_jobs_project ON jobs(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_jobs_run ON jobs(run_id);
CREATE TABLE IF NOT EXISTS run_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL,
  run_id TEXT,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_run_events_project ON run_events(project_id, id);
CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, id);
CREATE INDEX IF NOT EXISTS idx_run_events_created ON run_events(created_at);
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at);
CREATE TABLE IF NOT EXISTS wallets (
  owner TEXT PRIMARY KEY,
  balance INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS credit_ledger (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  ref_id TEXT NOT NULL,
  meta_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_ledger_ref ON credit_ledger(owner, type, ref_id);
CREATE INDEX IF NOT EXISTS idx_credit_ledger_owner ON credit_ledger(owner, created_at);
CREATE TABLE IF NOT EXISTS analytics_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner TEXT NOT NULL,
  day TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_analytics_events_name_day ON analytics_events(name, day);
CREATE INDEX IF NOT EXISTS idx_analytics_events_day_owner ON analytics_events(day, owner);
CREATE INDEX IF NOT EXISTS idx_analytics_events_created ON analytics_events(created_at);
`;

/** 显式迁移（幂等）：新库建全套；旧库按 expand 方式补列/补表；最后登记 schema_migrations */
export function migrateSqlite(db: SqliteDb, now = Date.now()): void {
  db.exec(FRESH_SCHEMA);
  const cols = (table: string): Set<string> => {
    const rows = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[];
    return new Set(rows.map((r) => r.name));
  };
  const projectCols = cols('projects');
  const addProjectCol = (name: string, ddl: string) => {
    if (!projectCols.has(name)) db.exec(`ALTER TABLE projects ADD COLUMN ${ddl}`);
  };
  addProjectCol('active_run_id', 'active_run_id TEXT');
  addProjectCol('publish_mode', "publish_mode TEXT NOT NULL DEFAULT 'latest'");
  addProjectCol('published_version_id', 'published_version_id TEXT');
  // versions 表 expand 补列：多文件产物（files_json），老库/旧版本自动兼容
  const versionCols = cols('versions');
  if (!versionCols.has('files_json')) db.exec('ALTER TABLE versions ADD COLUMN files_json TEXT');
  if (!versionCols.has('verify_json')) db.exec('ALTER TABLE versions ADD COLUMN verify_json TEXT');
  db.prepare('INSERT OR REPLACE INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
    MIGRATION_VERSION,
    now,
  );
}

export function isSqliteReady(db: SqliteDb): boolean {
  try {
    const row = db
      .prepare('SELECT version FROM schema_migrations WHERE version = ?')
      .get(MIGRATION_VERSION) as unknown as { version: string } | undefined;
    return Boolean(row);
  } catch {
    return false;
  }
}

export function openSqlite(file: string, opts: { autoSchema?: boolean } = {}): SqliteDb {
  const autoSchema = opts.autoSchema !== false;
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }
  const db = new DatabaseSync(file);
  if (file !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA busy_timeout = 3000;');
  if (autoSchema) migrateSqlite(db);
  return db;
}

// ─── rows ─────────────────────────────────────────────────────────────────────

interface ProjectRow {
  id: string;
  slug: string;
  owner: string;
  is_seed: number;
  title: string;
  initial_prompt: string;
  status: string;
  current_version_id: string | null;
  active_run_id: string | null;
  publish_mode: string;
  published_version_id: string | null;
  created_at: number;
  updated_at: number;
  version_count?: number;
}
interface PlanRow {
  id: string;
  project_id: string;
  version: number;
  status: string;
  content_json: string;
  edited_by_user: number;
  created_at: number;
  approved_at: number | null;
  expires_at: number;
}
interface MessageRow {
  id: string;
  project_id: string;
  role: string;
  kind: string;
  content: string;
  version_id: string | null;
  created_at: number;
}
interface VersionRow {
  id: string;
  project_id: string;
  number: number;
  kind: string;
  html?: string;
  files_json?: string | null;
  verify_json?: string | null;
  summary: string;
  plan_json?: string | null;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  duration_ms: number;
  parent_id: string | null;
  created_at: number;
}
interface RunRow {
  id: string;
  project_id: string;
  run_id: string;
  kind: string;
  agent: string | null;
  tool: string | null;
  status: string;
  model: string | null;
  prompt_version: string;
  prompt_tokens: number;
  completion_tokens: number;
  cost_est: number;
  duration_ms: number;
  ttft_ms: number;
  error_code: string | null;
  meta_json: string | null;
  created_at: number;
}
interface IdemRow {
  owner: string;
  key: string;
  endpoint: string;
  request_hash: string;
  resource_id: string | null;
  response_status: number;
  response_body: string;
  created_at: number;
}
interface JobRow {
  id: string;
  project_id: string;
  run_id: string;
  kind: string;
  payload_json: string;
  status: string;
  attempts: number;
  max_attempts: number;
  available_at: number;
  lease_expires_at: number | null;
  worker_id: string | null;
  cancel_requested: number;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}
interface RunEventRow {
  id: number;
  project_id: string;
  run_id: string | null;
  type: string;
  payload: string;
  created_at: number;
}
interface CreditLedgerRow {
  id: string;
  owner: string;
  type: string;
  amount: number;
  balance_after: number;
  ref_id: string;
  meta_json: string | null;
  created_at: number;
}
interface AnalyticsEventRow {
  id: string;
  name: string;
  owner: string;
  day: string;
  created_at: number;
}

const PROJECT_SELECT = `
  SELECT p.*, (SELECT COUNT(*) FROM versions v WHERE v.project_id = p.id) AS version_count
  FROM projects p
`;

function mapStatus(s: string): ProjectStatus {
  return (s === 'generating' ? 'building' : s) as ProjectStatus;
}

function toProject(row: ProjectRow): ProjectDTO {
  return {
    id: row.id,
    slug: row.slug,
    owner: row.owner,
    title: row.title,
    initialPrompt: row.initial_prompt,
    status: mapStatus(row.status),
    currentVersionId: row.current_version_id,
    activeRunId: row.active_run_id ?? null,
    publishMode: ((row.publish_mode as PublishMode) || 'latest') as PublishMode,
    publishedVersionId: row.published_version_id ?? null,
    isSeed: row.is_seed === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    versionCount: row.version_count ?? 0,
  };
}

function toPlan(row: PlanRow): PlanDTO {
  return {
    id: row.id,
    projectId: row.project_id,
    version: row.version,
    status: row.status as PlanStatus,
    plan: JSON.parse(row.content_json) as Plan,
    editedByUser: row.edited_by_user === 1,
    createdAt: row.created_at,
    approvedAt: row.approved_at,
    expiresAt: row.expires_at,
  };
}

function toMessage(row: MessageRow): MessageDTO {
  return {
    id: row.id,
    projectId: row.project_id,
    role: row.role as MessageRole,
    kind: row.kind as MessageKind,
    content: row.content,
    versionId: row.version_id,
    createdAt: row.created_at,
  };
}

function toVersionMeta(row: VersionRow): VersionMetaDTO {
  return {
    id: row.id,
    projectId: row.project_id,
    number: row.number,
    kind: row.kind as VersionKind,
    summary: row.summary,
    model: row.model,
    promptTokens: row.prompt_tokens,
    completionTokens: row.completion_tokens,
    durationMs: row.duration_ms,
    parentId: row.parent_id,
    createdAt: row.created_at,
    verification: parseVerifyJson(row.verify_json),
  };
}

/** 解析 versions.verify_json（服务端沙箱验收结论）。损坏 / 空值返回 null，等价「未验收」 */
function parseVerifyJson(raw: string | null | undefined): VersionVerification | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as VersionVerification;
  } catch {
    return null;
  }
}

/** 解析 versions.files_json（多文件产物）。损坏 / 空值返回 null，与「无多文件」等价 */
function parseFilesJson(raw: string | null | undefined): Record<string, string> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const files: Record<string, string> = {};
    for (const [name, content] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof content === 'string') files[name] = content;
    }
    return Object.keys(files).length > 0 ? files : null;
  } catch {
    return null;
  }
}

function toRun(row: RunRow): RunDTO {
  return {
    id: row.id,
    projectId: row.project_id,
    runId: row.run_id,
    kind: row.kind as RunKind,
    agent: (row.agent as AgentId | null) ?? null,
    tool: (row.tool as ToolName | null) ?? null,
    status: row.status as RunStatus,
    model: row.model,
    promptVersion: row.prompt_version,
    promptTokens: row.prompt_tokens,
    completionTokens: row.completion_tokens,
    costEst: row.cost_est,
    durationMs: row.duration_ms,
    ttftMs: row.ttft_ms,
    errorCode: row.error_code,
    metaJson: row.meta_json,
    createdAt: row.created_at,
  };
}

function toIdem(row: IdemRow): IdempotencyRecord {
  return {
    owner: row.owner,
    key: row.key,
    endpoint: row.endpoint,
    requestHash: row.request_hash,
    resourceId: row.resource_id,
    responseStatus: row.response_status,
    responseBody: row.response_body,
    createdAt: row.created_at,
  };
}

function parsePayload(raw: string): Record<string, unknown> {
  try {
    const obj = JSON.parse(raw) as unknown;
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function toJob(row: JobRow): JobDTO {
  return {
    id: row.id,
    projectId: row.project_id,
    runId: row.run_id,
    kind: row.kind as JobDTO['kind'],
    payload: parsePayload(row.payload_json),
    status: row.status as JobStatus,
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    availableAt: Number(row.available_at),
    leaseExpiresAt: row.lease_expires_at == null ? null : Number(row.lease_expires_at),
    workerId: row.worker_id ?? null,
    cancelRequested: row.cancel_requested === 1,
    lastError: row.last_error ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function toRunEvent(row: RunEventRow): RunEventDTO {
  return {
    id: Number(row.id),
    projectId: row.project_id,
    runId: row.run_id ?? null,
    type: row.type,
    payload: row.payload,
    createdAt: Number(row.created_at),
  };
}

function toCreditLedger(row: CreditLedgerRow): CreditLedgerDTO {
  return {
    id: row.id,
    owner: row.owner,
    type: row.type as CreditLedgerType,
    amount: Number(row.amount),
    balanceAfter: Number(row.balance_after),
    refId: row.ref_id,
    metaJson: row.meta_json ?? null,
    createdAt: Number(row.created_at),
  };
}

function toAnalyticsEvent(row: AnalyticsEventRow): AnalyticsEventDTO {
  return {
    id: row.id,
    name: row.name,
    owner: row.owner,
    day: row.day,
    createdAt: Number(row.created_at),
  };
}

export function createSqliteStore(db: SqliteDb): Store {
  const api: Store = {
    async createProject(input: CreateProjectInput): Promise<ProjectDTO> {
      const now = input.now ?? Date.now();
      db.prepare(
        `INSERT INTO projects (id, slug, owner, is_seed, title, initial_prompt, status, current_version_id, active_run_id, publish_mode, published_version_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, 'latest', NULL, ?, ?)`,
      ).run(
        input.id,
        input.slug,
        input.owner,
        input.isSeed ? 1 : 0,
        input.title,
        input.initialPrompt,
        input.status ?? 'planning',
        input.activeRunId ?? null,
        now,
        now,
      );
      return (await api.getProject(input.id))!;
    },

    async getProject(id: string): Promise<ProjectDTO | null> {
      const row = db.prepare(`${PROJECT_SELECT} WHERE p.id = ?`).get(id) as unknown as ProjectRow | undefined;
      return row ? toProject(row) : null;
    },

    async getProjectBySlug(slug: string): Promise<ProjectDTO | null> {
      const row = db.prepare(`${PROJECT_SELECT} WHERE p.slug = ?`).get(slug) as unknown as ProjectRow | undefined;
      return row ? toProject(row) : null;
    },

    async updateProject(id: string, patch: UpdateProjectPatch): Promise<void> {
      const { sets, values } = buildSet(patch);
      if (sets.length === 0) return;
      values.push(id);
      db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    },

    async casUpdateProject(
      id: string,
      expect: CasExpectation,
      patch: UpdateProjectPatch,
      now = Date.now(),
    ): Promise<boolean> {
      const { sets, values } = buildSet(patch);
      sets.push('updated_at = ?');
      values.push(now);
      const where: string[] = ['id = ?'];
      values.push(id);
      if (expect.status !== undefined) {
        where.push('status = ?');
        values.push(expect.status);
      }
      if (expect.activeRunId !== undefined) {
        if (expect.activeRunId === null) where.push('active_run_id IS NULL');
        else {
          where.push('active_run_id = ?');
          values.push(expect.activeRunId);
        }
      }
      const res = db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE ${where.join(' AND ')}`).run(...values);
      return Number(res.changes) > 0;
    },

    async deleteProject(id: string): Promise<void> {
      db.prepare('DELETE FROM messages WHERE project_id = ?').run(id);
      db.prepare('DELETE FROM versions WHERE project_id = ?').run(id);
      db.prepare('DELETE FROM plans WHERE project_id = ?').run(id);
      db.prepare('DELETE FROM runs WHERE project_id = ?').run(id);
      db.prepare('DELETE FROM jobs WHERE project_id = ?').run(id);
      db.prepare('DELETE FROM run_events WHERE project_id = ?').run(id);
      db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    },

    async listProjectsByOwner(owner: string, limit = 50): Promise<ProjectDTO[]> {
      const rows = db
        .prepare(`${PROJECT_SELECT} WHERE p.owner = ? AND p.is_seed = 0 ORDER BY p.updated_at DESC LIMIT ?`)
        .all(owner, limit) as unknown as ProjectRow[];
      return rows.map(toProject);
    },

    async listSeedProjects(limit = 12): Promise<ProjectDTO[]> {
      const rows = db
        .prepare(`${PROJECT_SELECT} WHERE p.is_seed = 1 ORDER BY p.updated_at DESC LIMIT ?`)
        .all(limit) as unknown as ProjectRow[];
      return rows.map(toProject);
    },

    async reapStaleProjects(
      staleBefore: number,
      now = Date.now(),
    ): Promise<{ id: string; owner: string; runId: string | null }[]> {
      const rows = db
        .prepare(
          `SELECT id, owner, status, active_run_id FROM projects WHERE status IN ('planning','building','verifying','healing') AND updated_at < ?`,
        )
        .all(staleBefore) as unknown as {
        id: string;
        owner: string;
        status: string;
        active_run_id: string | null;
      }[];
      const reaped: { id: string; owner: string; runId: string | null }[] = [];
      for (const r of rows) {
        const res = db
          .prepare(
            `UPDATE projects SET status = 'error', active_run_id = NULL, updated_at = ? WHERE id = ? AND status = ? AND updated_at < ?`,
          )
          .run(now, r.id, r.status, staleBefore);
        if (Number(res.changes) > 0) reaped.push({ id: r.id, owner: r.owner, runId: r.active_run_id ?? null });
      }
      return reaped;
    },

    async expirePendingPlans(now = Date.now()): Promise<{ id: string; owner: string }[]> {
      const rows = db
        .prepare(
          `SELECT DISTINCT p.id AS id, p.owner AS owner FROM projects p
           JOIN plans pl ON pl.project_id = p.id AND pl.status = 'draft'
           WHERE p.status = 'awaiting_approval' AND pl.expires_at < ?`,
        )
        .all(now) as unknown as { id: string; owner: string }[];
      const expired: { id: string; owner: string }[] = [];
      for (const r of rows) {
        const res = db
          .prepare(
            `UPDATE projects SET status = 'error', active_run_id = NULL, updated_at = ? WHERE id = ? AND status = 'awaiting_approval'`,
          )
          .run(now, r.id);
        if (Number(res.changes) > 0) {
          db.prepare(`UPDATE plans SET status = 'expired' WHERE project_id = ? AND status = 'draft'`).run(r.id);
          expired.push({ id: r.id, owner: r.owner });
        }
      }
      return expired;
    },

    async addMessage(input: AddMessageInput): Promise<MessageDTO> {
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      const versionId = input.versionId ?? null;
      db.prepare(
        `INSERT INTO messages (id, project_id, role, kind, content, version_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, input.projectId, input.role, input.kind, input.content, versionId, now);
      return {
        id,
        projectId: input.projectId,
        role: input.role,
        kind: input.kind,
        content: input.content,
        versionId,
        createdAt: now,
      };
    },

    async listMessages(projectId: string): Promise<MessageDTO[]> {
      const rows = db
        .prepare('SELECT * FROM messages WHERE project_id = ? ORDER BY created_at ASC, rowid ASC')
        .all(projectId) as unknown as MessageRow[];
      return rows.map(toMessage);
    },

    async addVersion(input: AddVersionInput): Promise<VersionMetaDTO> {
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      const maxRow = db
        .prepare('SELECT COALESCE(MAX(number), 0) AS max FROM versions WHERE project_id = ?')
        .get(input.projectId) as unknown as { max: number };
      const number = (maxRow?.max ?? 0) + 1;
      db.prepare(
        `INSERT INTO versions (id, project_id, number, kind, html, files_json, summary, plan_json, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.projectId,
        number,
        input.kind,
        input.html,
        input.files && Object.keys(input.files).length > 0 ? JSON.stringify(input.files) : null,
        input.summary,
        input.plan ? JSON.stringify(input.plan) : null,
        input.model ?? '',
        input.promptTokens ?? 0,
        input.completionTokens ?? 0,
        input.durationMs ?? 0,
        input.parentId ?? null,
        now,
      );
      return (await api.getVersionMeta(id))!;
    },

    async getVersion(id: string): Promise<VersionDTO | null> {
      const row = db.prepare('SELECT * FROM versions WHERE id = ?').get(id) as unknown as VersionRow | undefined;
      if (!row) return null;
      return {
        ...toVersionMeta(row),
        html: row.html ?? '',
        files: parseFilesJson(row.files_json),
        verification: parseVerifyJson(row.verify_json),
      };
    },

    async getVersionMeta(id: string): Promise<VersionMetaDTO | null> {
      const row = db
        .prepare(
          `SELECT id, project_id, number, kind, summary, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at FROM versions WHERE id = ?`,
        )
        .get(id) as unknown as VersionRow | undefined;
      return row ? toVersionMeta(row) : null;
    },

    async listVersions(projectId: string): Promise<VersionMetaDTO[]> {
      const rows = db
        .prepare(
          `SELECT id, project_id, number, kind, summary, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at, verify_json FROM versions WHERE project_id = ? ORDER BY number ASC`,
        )
        .all(projectId) as unknown as VersionRow[];
      return rows.map(toVersionMeta);
    },

    async setVersionVerification(versionId: string, verification: VersionVerification | null): Promise<boolean> {
      const res = db
        .prepare('UPDATE versions SET verify_json = ? WHERE id = ?')
        .run(verification ? JSON.stringify(verification) : null, versionId) as unknown as { changes: number };
      return Number(res.changes) === 1;
    },

    async hasHealChild(versionId: string): Promise<boolean> {
      const row = db
        .prepare(`SELECT 1 AS hit FROM versions WHERE parent_id = ? AND kind = 'heal' LIMIT 1`)
        .get(versionId) as unknown as { hit: number } | undefined;
      return Boolean(row);
    },

    async createPlan(input: CreatePlanInput): Promise<PlanDTO> {
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      const maxRow = db
        .prepare('SELECT COALESCE(MAX(version), 0) AS max FROM plans WHERE project_id = ?')
        .get(input.projectId) as unknown as { max: number };
      const version = (maxRow?.max ?? 0) + 1;
      db.prepare(
        `INSERT INTO plans (id, project_id, version, status, content_json, edited_by_user, created_at, approved_at, expires_at)
         VALUES (?, ?, ?, 'draft', ?, 0, ?, NULL, ?)`,
      ).run(id, input.projectId, version, JSON.stringify(input.plan), now, input.expiresAt);
      return (await api.getPlan(id))!;
    },

    async getPlan(id: string): Promise<PlanDTO | null> {
      const row = db.prepare('SELECT * FROM plans WHERE id = ?').get(id) as unknown as PlanRow | undefined;
      return row ? toPlan(row) : null;
    },

    async getLatestPlan(projectId: string): Promise<PlanDTO | null> {
      const row = db
        .prepare('SELECT * FROM plans WHERE project_id = ? ORDER BY version DESC LIMIT 1')
        .get(projectId) as unknown as PlanRow | undefined;
      return row ? toPlan(row) : null;
    },

    async listPlans(projectId: string): Promise<PlanDTO[]> {
      const rows = db
        .prepare('SELECT * FROM plans WHERE project_id = ? ORDER BY version ASC')
        .all(projectId) as unknown as PlanRow[];
      return rows.map(toPlan);
    },

    async updatePlan(id: string, patch: UpdatePlanPatch): Promise<void> {
      const sets: string[] = [];
      const values: (string | number | null)[] = [];
      if (patch.status !== undefined) {
        sets.push('status = ?');
        values.push(patch.status);
      }
      if (patch.plan !== undefined) {
        sets.push('content_json = ?');
        values.push(JSON.stringify(patch.plan));
      }
      if (patch.editedByUser !== undefined) {
        sets.push('edited_by_user = ?');
        values.push(patch.editedByUser ? 1 : 0);
      }
      if (patch.approvedAt !== undefined) {
        sets.push('approved_at = ?');
        values.push(patch.approvedAt);
      }
      if (sets.length === 0) return;
      values.push(id);
      db.prepare(`UPDATE plans SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    },

    async supersedePlans(projectId: string): Promise<void> {
      db.prepare(
        `UPDATE plans SET status = 'superseded' WHERE project_id = ? AND status IN ('draft','approved','edited')`,
      ).run(projectId);
    },

    async addRun(input: AddRunInput): Promise<RunDTO> {
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      db.prepare(
        `INSERT INTO runs (id, project_id, run_id, kind, agent, tool, status, model, prompt_version, prompt_tokens, completion_tokens, cost_est, duration_ms, ttft_ms, error_code, meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.projectId,
        input.runId,
        input.kind,
        input.agent ?? null,
        input.tool ?? null,
        input.status ?? 'succeeded',
        input.model ?? null,
        input.promptVersion ?? '',
        input.promptTokens ?? 0,
        input.completionTokens ?? 0,
        input.costEst ?? 0,
        input.durationMs ?? 0,
        input.ttftMs ?? 0,
        input.errorCode ?? null,
        input.metaJson ?? null,
        now,
      );
      return {
        id,
        projectId: input.projectId,
        runId: input.runId,
        kind: input.kind,
        agent: input.agent ?? null,
        tool: input.tool ?? null,
        status: input.status ?? 'succeeded',
        model: input.model ?? null,
        promptVersion: input.promptVersion ?? '',
        promptTokens: input.promptTokens ?? 0,
        completionTokens: input.completionTokens ?? 0,
        costEst: input.costEst ?? 0,
        durationMs: input.durationMs ?? 0,
        ttftMs: input.ttftMs ?? 0,
        errorCode: input.errorCode ?? null,
        metaJson: input.metaJson ?? null,
        createdAt: now,
      };
    },

    async listRuns(opts: { limit?: number; projectId?: string; runId?: string } = {}): Promise<RunDTO[]> {
      const where: string[] = [];
      const values: (string | number)[] = [];
      if (opts.projectId) {
        where.push('project_id = ?');
        values.push(opts.projectId);
      }
      if (opts.runId) {
        where.push('run_id = ?');
        values.push(opts.runId);
      }
      const limit = opts.limit ?? 200;
      values.push(limit);
      const sql = `SELECT * FROM runs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, rowid DESC LIMIT ?`;
      const rows = db.prepare(sql).all(...values) as unknown as RunRow[];
      return rows.map(toRun);
    },

    async getLatestRunId(projectId: string): Promise<string | null> {
      const row = db
        .prepare('SELECT run_id FROM runs WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
        .get(projectId) as unknown as { run_id: string } | undefined;
      return row?.run_id ?? null;
    },

    async consumeQuota(owner: string, limitPerDay: number, now = Date.now()): Promise<QuotaResult> {
      const day = dayKey(now);
      db.prepare(
        `INSERT INTO quotas (owner, day, used, limit_value, updated_at) VALUES (?, ?, 0, ?, ?)
         ON CONFLICT(owner, day) DO UPDATE SET limit_value = excluded.limit_value, updated_at = excluded.updated_at`,
      ).run(owner, day, limitPerDay, now);
      const res = db
        .prepare('UPDATE quotas SET used = used + 1, updated_at = ? WHERE owner = ? AND day = ? AND used < ?')
        .run(now, owner, day, limitPerDay);
      const row = db
        .prepare('SELECT used, limit_value FROM quotas WHERE owner = ? AND day = ?')
        .get(owner, day) as unknown as { used: number; limit_value: number };
      return { ok: Number(res.changes) > 0, used: row?.used ?? 0, limit: row?.limit_value ?? limitPerDay };
    },

    async refundQuota(owner: string, now = Date.now()): Promise<void> {
      const day = dayKey(now);
      db.prepare(
        'UPDATE quotas SET used = CASE WHEN used > 0 THEN used - 1 ELSE 0 END, updated_at = ? WHERE owner = ? AND day = ?',
      ).run(now, owner, day);
    },

    async getIdempotency(owner: string, key: string): Promise<IdempotencyRecord | null> {
      const row = db
        .prepare('SELECT * FROM idempotency_keys WHERE owner = ? AND key = ?')
        .get(owner, key) as unknown as IdemRow | undefined;
      return row ? toIdem(row) : null;
    },

    async insertIdempotency(record: IdempotencyRecord): Promise<boolean> {
      const res = db
        .prepare(
          `INSERT OR IGNORE INTO idempotency_keys (owner, key, endpoint, request_hash, resource_id, response_status, response_body, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          record.owner,
          record.key,
          record.endpoint,
          record.requestHash,
          record.resourceId,
          record.responseStatus,
          record.responseBody,
          record.createdAt,
        );
      return Number(res.changes) > 0;
    },

    async deleteIdempotency(owner: string, key: string): Promise<void> {
      db.prepare('DELETE FROM idempotency_keys WHERE owner = ? AND key = ?').run(owner, key);
    },

    // ─── 基础设施：任务队列 ─────────────────────────────────────────────────────
    async enqueueJob(input: EnqueueJobInput): Promise<JobDTO> {
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      db.prepare(
        `INSERT INTO jobs (id, project_id, run_id, kind, payload_json, status, attempts, max_attempts, available_at, lease_expires_at, worker_id, cancel_requested, last_error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, ?, NULL, NULL, 0, NULL, ?, ?)`,
      ).run(
        id,
        input.projectId,
        input.runId,
        input.kind,
        JSON.stringify(input.payload ?? {}),
        Math.max(1, input.maxAttempts ?? 2),
        input.availableAt ?? now,
        now,
        now,
      );
      return (await api.getJob(id))!;
    },

    async claimJob(input: ClaimJobInput): Promise<JobDTO | null> {
      const now = input.now ?? Date.now();
      const leaseExpires = now + input.leaseMs;
      // 清理租约过期且不可再重试（或已请求取消）的 running 任务
      db.prepare(
        `UPDATE jobs SET status = CASE WHEN cancel_requested = 1 THEN 'cancelled' ELSE 'failed' END,
           lease_expires_at = NULL,
           last_error = CASE WHEN cancel_requested = 1 THEN COALESCE(last_error, 'cancelled') ELSE COALESCE(last_error, 'lease expired') END,
           updated_at = ?
         WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?
           AND (cancel_requested = 1 OR attempts >= max_attempts)`,
      ).run(now, now);
      const row = db
        .prepare(
          `UPDATE jobs SET status = 'running', attempts = attempts + 1, worker_id = ?, lease_expires_at = ?, updated_at = ?
           WHERE id = (
             SELECT id FROM jobs
             WHERE (status = 'queued' AND available_at <= ?)
                OR (status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ? AND attempts < max_attempts)
             ORDER BY created_at ASC, id ASC LIMIT 1
           )
           RETURNING *`,
        )
        .get(input.workerId, leaseExpires, now, now, now) as unknown as JobRow | undefined;
      return row ? toJob(row) : null;
    },

    async heartbeatJob(
      id: string,
      workerId: string,
      leaseMs: number,
      now = Date.now(),
    ): Promise<{ ok: boolean; cancelRequested: boolean }> {
      const res = db
        .prepare(
          `UPDATE jobs SET lease_expires_at = ?, updated_at = ? WHERE id = ? AND worker_id = ? AND status = 'running'`,
        )
        .run(now + leaseMs, now, id, workerId);
      if (Number(res.changes) === 0) return { ok: false, cancelRequested: true };
      const row = db.prepare('SELECT cancel_requested FROM jobs WHERE id = ?').get(id) as unknown as
        { cancel_requested: number } | undefined;
      return { ok: true, cancelRequested: row?.cancel_requested === 1 };
    },

    async completeJob(
      id: string,
      workerId: string,
      status: 'succeeded' | 'failed' | 'cancelled',
      lastError: string | null = null,
      now = Date.now(),
    ): Promise<boolean> {
      const res = db
        .prepare(
          `UPDATE jobs SET status = ?, last_error = ?, lease_expires_at = NULL, updated_at = ?
           WHERE id = ? AND worker_id = ? AND status = 'running'`,
        )
        .run(status, lastError, now, id, workerId);
      return Number(res.changes) > 0;
    },

    async getJob(id: string): Promise<JobDTO | null> {
      const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as unknown as JobRow | undefined;
      return row ? toJob(row) : null;
    },

    async listJobs(
      opts: { projectId?: string; runId?: string; status?: JobStatus; limit?: number } = {},
    ): Promise<JobDTO[]> {
      const where: string[] = [];
      const values: (string | number)[] = [];
      if (opts.projectId) {
        where.push('project_id = ?');
        values.push(opts.projectId);
      }
      if (opts.runId) {
        where.push('run_id = ?');
        values.push(opts.runId);
      }
      if (opts.status) {
        where.push('status = ?');
        values.push(opts.status);
      }
      const limit = Math.min(1000, Math.max(1, opts.limit ?? 100));
      values.push(limit);
      const rows = db
        .prepare(
          `SELECT * FROM jobs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC LIMIT ?`,
        )
        .all(...values) as unknown as JobRow[];
      return rows.map(toJob);
    },

    async requestCancelJob(projectId: string, runId: string, now = Date.now()): Promise<number> {
      const res = db
        .prepare(
          `UPDATE jobs SET cancel_requested = 1, updated_at = ?
           WHERE project_id = ? AND run_id = ? AND status IN ('queued','running') AND cancel_requested = 0`,
        )
        .run(now, projectId, runId);
      return Number(res.changes);
    },

    // ─── 基础设施：可回放 SSE 事件日志 ──────────────────────────────────────────
    async appendRunEvent(input: AppendRunEventInput): Promise<RunEventDTO> {
      const now = input.now ?? Date.now();
      const runId = input.runId ?? null;
      const res = db
        .prepare(`INSERT INTO run_events (project_id, run_id, type, payload, created_at) VALUES (?, ?, ?, ?, ?)`)
        .run(input.projectId, runId, input.type, input.payload, now);
      return {
        id: Number(res.lastInsertRowid),
        projectId: input.projectId,
        runId,
        type: input.type,
        payload: input.payload,
        createdAt: now,
      };
    },

    async listRunEvents(opts: {
      projectId: string;
      runId?: string;
      afterId?: number;
      limit?: number;
    }): Promise<RunEventDTO[]> {
      const where = ['project_id = ?'];
      const values: (string | number)[] = [opts.projectId];
      if (opts.runId) {
        where.push('run_id = ?');
        values.push(opts.runId);
      }
      if (opts.afterId !== undefined) {
        where.push('id > ?');
        values.push(opts.afterId);
      }
      const limit = Math.min(1000, Math.max(1, opts.limit ?? 200));
      values.push(limit);
      const rows = db
        .prepare(`SELECT * FROM run_events WHERE ${where.join(' AND ')} ORDER BY id ASC LIMIT ?`)
        .all(...values) as unknown as RunEventRow[];
      return rows.map(toRunEvent);
    },

    async getLatestRunEventId(projectId: string): Promise<number> {
      const row = db
        .prepare('SELECT COALESCE(MAX(id), 0) AS id FROM run_events WHERE project_id = ?')
        .get(projectId) as unknown as { id: number };
      return Number(row?.id ?? 0);
    },

    async getFirstRunEventId(projectId: string, runId: string): Promise<number | null> {
      const row = db
        .prepare('SELECT MIN(id) AS id FROM run_events WHERE project_id = ? AND run_id = ?')
        .get(projectId, runId) as unknown as { id: number | null } | undefined;
      return row?.id == null ? null : Number(row.id);
    },

    async pruneRunEvents(before: number): Promise<number> {
      const res = db.prepare('DELETE FROM run_events WHERE created_at < ?').run(before);
      return Number(res.changes);
    },

    // ─── 基础设施：固定窗口限流桶（DB 计数，多实例一致）────────────────────────────
    async hitRateLimit(bucket: string, resetAt: number, now = Date.now()): Promise<{ count: number; resetAt: number }> {
      const row = db
        .prepare(
          `INSERT INTO rate_limits (bucket, count, reset_at, updated_at) VALUES (?, 1, ?, ?)
           ON CONFLICT(bucket) DO UPDATE SET count = rate_limits.count + 1, updated_at = excluded.updated_at
           RETURNING count, reset_at`,
        )
        .get(bucket, resetAt, now) as unknown as { count: number; reset_at: number };
      return { count: Number(row.count), resetAt: Number(row.reset_at) };
    },

    async pruneRateLimits(before: number): Promise<number> {
      const res = db.prepare('DELETE FROM rate_limits WHERE reset_at < ?').run(before);
      return Number(res.changes);
    },

    // ─── 商业化：积分钱包 / 账本（Phase 1）──────────────────────────────────────
    async getCreditBalance(owner: string): Promise<number> {
      const row = db.prepare('SELECT balance FROM wallets WHERE owner = ?').get(owner) as unknown as
        { balance: number } | undefined;
      return Number(row?.balance ?? 0);
    },

    async getCreditEntry(owner: string, type: CreditLedgerType, refId: string): Promise<CreditLedgerDTO | null> {
      const row = db
        .prepare('SELECT * FROM credit_ledger WHERE owner = ? AND type = ? AND ref_id = ?')
        .get(owner, type, refId) as unknown as CreditLedgerRow | undefined;
      return row ? toCreditLedger(row) : null;
    },

    async applyCreditEntry(input: ApplyCreditEntryInput): Promise<ApplyCreditEntryResult> {
      const now = input.now ?? Date.now();
      const id = input.id ?? crypto.randomUUID();
      const amount = Math.trunc(input.amount);
      const pre = db
        .prepare('SELECT * FROM credit_ledger WHERE owner = ? AND type = ? AND ref_id = ?')
        .get(input.owner, input.type, input.refId) as unknown as CreditLedgerRow | undefined;
      if (pre) {
        const bal = db.prepare('SELECT balance FROM wallets WHERE owner = ?').get(input.owner) as unknown as
          { balance: number } | undefined;
        return {
          ok: true,
          applied: false,
          duplicate: true,
          entry: toCreditLedger(pre),
          balance: Number(bal?.balance ?? 0),
        };
      }
      db.prepare('INSERT OR IGNORE INTO wallets (owner, balance, updated_at) VALUES (?, 0, ?)').run(input.owner, now);
      db.exec('BEGIN IMMEDIATE');
      try {
        const existing = db
          .prepare('SELECT * FROM credit_ledger WHERE owner = ? AND type = ? AND ref_id = ?')
          .get(input.owner, input.type, input.refId) as unknown as CreditLedgerRow | undefined;
        if (existing) {
          const balRow = db.prepare('SELECT balance FROM wallets WHERE owner = ?').get(input.owner) as unknown as {
            balance: number;
          };
          db.exec('COMMIT');
          return {
            ok: true,
            applied: false,
            duplicate: true,
            entry: toCreditLedger(existing),
            balance: Number(balRow?.balance ?? 0),
          };
        }
        const upd = db
          .prepare('UPDATE wallets SET balance = balance + ?, updated_at = ? WHERE owner = ? AND balance + ? >= 0')
          .run(amount, now, input.owner, amount);
        if (Number(upd.changes) === 0) {
          const balRow = db.prepare('SELECT balance FROM wallets WHERE owner = ?').get(input.owner) as unknown as
            { balance: number } | undefined;
          db.exec('ROLLBACK');
          return { ok: false, applied: false, duplicate: false, entry: null, balance: Number(balRow?.balance ?? 0) };
        }
        const balRow = db.prepare('SELECT balance FROM wallets WHERE owner = ?').get(input.owner) as unknown as {
          balance: number;
        };
        const balance = Number(balRow.balance);
        db.prepare(
          `INSERT INTO credit_ledger (id, owner, type, amount, balance_after, ref_id, meta_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, input.owner, input.type, amount, balance, input.refId, input.metaJson ?? null, now);
        db.exec('COMMIT');
        const entry: CreditLedgerDTO = {
          id,
          owner: input.owner,
          type: input.type,
          amount,
          balanceAfter: balance,
          refId: input.refId,
          metaJson: input.metaJson ?? null,
          createdAt: now,
        };
        return { ok: true, applied: true, duplicate: false, entry, balance };
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          /* already rolled back */
        }
        const dup = db
          .prepare('SELECT * FROM credit_ledger WHERE owner = ? AND type = ? AND ref_id = ?')
          .get(input.owner, input.type, input.refId) as unknown as CreditLedgerRow | undefined;
        if (dup) {
          const balRow = db.prepare('SELECT balance FROM wallets WHERE owner = ?').get(input.owner) as unknown as
            { balance: number } | undefined;
          return {
            ok: true,
            applied: false,
            duplicate: true,
            entry: toCreditLedger(dup),
            balance: Number(balRow?.balance ?? 0),
          };
        }
        throw err;
      }
    },

    async listCreditLedger(owner: string, limit = 50): Promise<CreditLedgerDTO[]> {
      const rows = db
        .prepare('SELECT * FROM credit_ledger WHERE owner = ? ORDER BY created_at DESC, id DESC LIMIT ?')
        .all(owner, Math.min(500, Math.max(1, limit))) as unknown as CreditLedgerRow[];
      return rows.map(toCreditLedger);
    },

    // ─── 产品埋点：消费 token 动作的 PV / UV（ADR-005）────────────────────────────
    async insertAnalyticsEvent(input: AnalyticsEventInput): Promise<AnalyticsEventDTO> {
      const now = input.now ?? Date.now();
      const id = input.id ?? crypto.randomUUID();
      const day = input.day ?? dayKey(now);
      const row: AnalyticsEventRow = { id, name: input.name, owner: input.owner, day, created_at: now };
      db.prepare('INSERT INTO analytics_events (id, name, owner, day, created_at) VALUES (?, ?, ?, ?, ?)').run(
        row.id,
        row.name,
        row.owner,
        row.day,
        row.created_at,
      );
      return toAnalyticsEvent(row);
    },

    async getActionAnalytics(opts: {
      today: string;
      sinceDay: string;
      actions: readonly string[];
    }): Promise<ActionAnalyticsResult> {
      const actions = [...new Set(opts.actions)].filter(Boolean);
      const zero = { todayPv: 0, todayUv: 0, rangePv: 0, rangeUv: 0, totalPv: 0, totalUv: 0 };
      if (actions.length === 0) return { rows: [], overall: zero };
      const placeholders = actions.map(() => '?').join(',');
      const metrics = `
        SUM(CASE WHEN day = ? THEN 1 ELSE 0 END) AS today_pv,
        COUNT(DISTINCT CASE WHEN day = ? THEN owner END) AS today_uv,
        SUM(CASE WHEN day >= ? THEN 1 ELSE 0 END) AS range_pv,
        COUNT(DISTINCT CASE WHEN day >= ? THEN owner END) AS range_uv,
        COUNT(*) AS total_pv,
        COUNT(DISTINCT owner) AS total_uv`;
      const params = [opts.today, opts.today, opts.sinceDay, opts.sinceDay, ...actions];
      type Raw = {
        action?: string;
        today_pv: number | null;
        today_uv: number | null;
        range_pv: number | null;
        range_uv: number | null;
        total_pv: number | null;
        total_uv: number | null;
      };
      const mapMetrics = (r: Raw | undefined) => ({
        todayPv: Number(r?.today_pv ?? 0),
        todayUv: Number(r?.today_uv ?? 0),
        rangePv: Number(r?.range_pv ?? 0),
        rangeUv: Number(r?.range_uv ?? 0),
        totalPv: Number(r?.total_pv ?? 0),
        totalUv: Number(r?.total_uv ?? 0),
      });
      const grouped = db
        .prepare(
          `SELECT name AS action, ${metrics}
           FROM analytics_events WHERE name IN (${placeholders})
           GROUP BY name ORDER BY name ASC`,
        )
        .all(...params) as unknown as Raw[];
      const rows: ActionAnalyticsRow[] = grouped.map((r) => ({
        action: String(r.action ?? ''),
        ...mapMetrics(r),
      }));
      const overallRow = db
        .prepare(`SELECT ${metrics} FROM analytics_events WHERE name IN (${placeholders})`)
        .get(...params) as unknown as Raw | undefined;
      return { rows, overall: mapMetrics(overallRow) };
    },

    async pruneAnalyticsEvents(before: number): Promise<number> {
      const res = db.prepare('DELETE FROM analytics_events WHERE created_at < ?').run(before);
      return Number(res.changes);
    },

    async ping(): Promise<void> {
      db.prepare('SELECT 1 AS ok').get();
    },
  };

  return api;
}

function buildSet(patch: UpdateProjectPatch): { sets: string[]; values: (string | number | null)[] } {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (patch.title !== undefined) {
    sets.push('title = ?');
    values.push(patch.title);
  }
  if (patch.status !== undefined) {
    sets.push('status = ?');
    values.push(patch.status);
  }
  if (patch.currentVersionId !== undefined) {
    sets.push('current_version_id = ?');
    values.push(patch.currentVersionId);
  }
  if (patch.activeRunId !== undefined) {
    if (patch.activeRunId === null) sets.push('active_run_id = NULL');
    else {
      sets.push('active_run_id = ?');
      values.push(patch.activeRunId);
    }
  }
  if (patch.publishMode !== undefined) {
    sets.push('publish_mode = ?');
    values.push(patch.publishMode);
  }
  if (patch.publishedVersionId !== undefined) {
    if (patch.publishedVersionId === null) sets.push('published_version_id = NULL');
    else {
      sets.push('published_version_id = ?');
      values.push(patch.publishedVersionId);
    }
  }
  return { sets, values };
}
