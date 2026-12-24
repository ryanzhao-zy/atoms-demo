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

/** 只依赖 query 的最小客户端接口：`pg.Pool` 与 `@electric-sql/pglite` 都满足 */
export interface PgQueryable {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export const MIGRATION_VERSION = '006_server_verify';

const CREATE_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS projects (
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
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  )`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS active_run_id TEXT`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS publish_mode TEXT NOT NULL DEFAULT 'latest'`,
  `ALTER TABLE projects ADD COLUMN IF NOT EXISTS published_version_id TEXT`,
  `CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    content_json TEXT NOT NULL,
    edited_by_user INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    approved_at BIGINT,
    expires_at BIGINT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_plans_project_version ON plans(project_id, version)`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    role TEXT NOT NULL,
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    version_id TEXT,
    created_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_messages_project ON messages(project_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS versions (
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
    created_at BIGINT NOT NULL
  )`,
  `ALTER TABLE versions ADD COLUMN IF NOT EXISTS files_json TEXT`,
  `ALTER TABLE versions ADD COLUMN IF NOT EXISTS verify_json TEXT`,
  `CREATE INDEX IF NOT EXISTS idx_versions_project ON versions(project_id, number)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_versions_project_number ON versions(project_id, number)`,
  `CREATE TABLE IF NOT EXISTS runs (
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
    cost_est DOUBLE PRECISION NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    ttft_ms INTEGER NOT NULL DEFAULT 0,
    error_code TEXT,
    meta_json TEXT,
    created_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_runs_project ON runs(project_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_runs_run ON runs(run_id)`,
  `CREATE TABLE IF NOT EXISTS quotas (
    owner TEXT NOT NULL,
    day TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    limit_value INTEGER NOT NULL DEFAULT 0,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (owner, day)
  )`,
  `CREATE TABLE IF NOT EXISTS idempotency_keys (
    owner TEXT NOT NULL,
    key TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    resource_id TEXT,
    response_status INTEGER NOT NULL DEFAULT 200,
    response_body TEXT NOT NULL DEFAULT '{}',
    created_at BIGINT NOT NULL,
    PRIMARY KEY (owner, key)
  )`,
  `CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'queued',
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 2,
    available_at BIGINT NOT NULL,
    lease_expires_at BIGINT,
    worker_id TEXT,
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_jobs_claim ON jobs(status, available_at, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_jobs_project ON jobs(project_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_jobs_run ON jobs(run_id)`,
  `CREATE TABLE IF NOT EXISTS run_events (
    id SERIAL PRIMARY KEY,
    project_id TEXT NOT NULL,
    run_id TEXT,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_run_events_project ON run_events(project_id, id)`,
  `CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, id)`,
  `CREATE INDEX IF NOT EXISTS idx_run_events_created ON run_events(created_at)`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    bucket TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    reset_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at)`,
  `CREATE TABLE IF NOT EXISTS wallets (
    owner TEXT PRIMARY KEY,
    balance INTEGER NOT NULL DEFAULT 0,
    updated_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS credit_ledger (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    type TEXT NOT NULL,
    amount INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    ref_id TEXT NOT NULL,
    meta_json TEXT,
    created_at BIGINT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_ledger_ref ON credit_ledger(owner, type, ref_id)`,
  `CREATE INDEX IF NOT EXISTS idx_credit_ledger_owner ON credit_ledger(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS analytics_events (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    owner TEXT NOT NULL,
    day TEXT NOT NULL,
    created_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_analytics_events_name_day ON analytics_events(name, day)`,
  `CREATE INDEX IF NOT EXISTS idx_analytics_events_day_owner ON analytics_events(day, owner)`,
  `CREATE INDEX IF NOT EXISTS idx_analytics_events_created ON analytics_events(created_at)`,
];

/** 显式迁移（幂等）：建表 / 补列 + 登记 schema_migrations */
export async function migratePg(client: PgQueryable, now = Date.now()): Promise<void> {
  for (const statement of CREATE_STATEMENTS) {
    await client.query(statement);
  }
  await client.query(
    `INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)
     ON CONFLICT (version) DO UPDATE SET applied_at = EXCLUDED.applied_at`,
    [MIGRATION_VERSION, now],
  );
}

const str = (v: unknown): string => (v == null ? '' : String(v));
const strOrNull = (v: unknown): string | null => (v == null ? null : String(v));
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0));

const PROJECT_SELECT = `
  SELECT p.*, (SELECT COUNT(*) FROM versions v WHERE v.project_id = p.id) AS version_count
  FROM projects p
`;
const VERSION_META_COLUMNS = `id, project_id, number, kind, summary, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at, verify_json`;

function mapStatus(s: string): ProjectStatus {
  return (s === 'generating' ? 'building' : s) as ProjectStatus;
}

function toProject(row: Record<string, unknown>): ProjectDTO {
  return {
    id: str(row.id),
    slug: str(row.slug),
    owner: str(row.owner),
    title: str(row.title),
    initialPrompt: str(row.initial_prompt),
    status: mapStatus(str(row.status)),
    currentVersionId: strOrNull(row.current_version_id),
    activeRunId: strOrNull(row.active_run_id),
    publishMode: (str(row.publish_mode) || 'latest') as PublishMode,
    publishedVersionId: strOrNull(row.published_version_id),
    isSeed: num(row.is_seed) === 1,
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    versionCount: num(row.version_count ?? 0),
  };
}

function toPlan(row: Record<string, unknown>): PlanDTO {
  return {
    id: str(row.id),
    projectId: str(row.project_id),
    version: num(row.version),
    status: str(row.status) as PlanStatus,
    plan: JSON.parse(str(row.content_json)) as Plan,
    editedByUser: num(row.edited_by_user) === 1,
    createdAt: num(row.created_at),
    approvedAt: row.approved_at == null ? null : num(row.approved_at),
    expiresAt: num(row.expires_at),
  };
}

function toMessage(row: Record<string, unknown>): MessageDTO {
  return {
    id: str(row.id),
    projectId: str(row.project_id),
    role: str(row.role) as MessageRole,
    kind: str(row.kind) as MessageKind,
    content: str(row.content),
    versionId: strOrNull(row.version_id),
    createdAt: num(row.created_at),
  };
}

function toVersionMeta(row: Record<string, unknown>): VersionMetaDTO {
  return {
    id: str(row.id),
    projectId: str(row.project_id),
    number: num(row.number),
    kind: str(row.kind) as VersionKind,
    summary: str(row.summary),
    model: str(row.model),
    promptTokens: num(row.prompt_tokens),
    completionTokens: num(row.completion_tokens),
    durationMs: num(row.duration_ms),
    parentId: strOrNull(row.parent_id),
    createdAt: num(row.created_at),
    verification: parseVerifyJson(row.verify_json),
  };
}

/** 解析 versions.verify_json（服务端沙箱验收结论）。损坏 / 空值返回 null，等价「未验收」 */
function parseVerifyJson(raw: unknown): VersionVerification | null {
  if (raw == null) return null;
  try {
    const parsed = JSON.parse(String(raw)) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as VersionVerification;
  } catch {
    return null;
  }
}

/** 解析 versions.files_json（多文件产物）。损坏 / 空值返回 null，与「无多文件」等价 */
function parseFilesJson(raw: unknown): Record<string, string> | null {
  if (raw == null) return null;
  try {
    const parsed = JSON.parse(String(raw)) as unknown;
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

function toRun(row: Record<string, unknown>): RunDTO {
  return {
    id: str(row.id),
    projectId: str(row.project_id),
    runId: str(row.run_id),
    kind: str(row.kind) as RunKind,
    agent: (strOrNull(row.agent) as AgentId | null) ?? null,
    tool: (strOrNull(row.tool) as ToolName | null) ?? null,
    status: str(row.status) as RunStatus,
    model: strOrNull(row.model),
    promptVersion: str(row.prompt_version),
    promptTokens: num(row.prompt_tokens),
    completionTokens: num(row.completion_tokens),
    costEst: num(row.cost_est),
    durationMs: num(row.duration_ms),
    ttftMs: num(row.ttft_ms),
    errorCode: strOrNull(row.error_code),
    metaJson: strOrNull(row.meta_json),
    createdAt: num(row.created_at),
  };
}

function toIdem(row: Record<string, unknown>): IdempotencyRecord {
  return {
    owner: str(row.owner),
    key: str(row.key),
    endpoint: str(row.endpoint),
    requestHash: str(row.request_hash),
    resourceId: strOrNull(row.resource_id),
    responseStatus: num(row.response_status),
    responseBody: str(row.response_body),
    createdAt: num(row.created_at),
  };
}

function parsePayload(raw: unknown): Record<string, unknown> {
  try {
    const obj = JSON.parse(str(raw)) as unknown;
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function toJob(row: Record<string, unknown>): JobDTO {
  return {
    id: str(row.id),
    projectId: str(row.project_id),
    runId: str(row.run_id),
    kind: str(row.kind) as JobDTO['kind'],
    payload: parsePayload(row.payload_json),
    status: str(row.status) as JobStatus,
    attempts: num(row.attempts),
    maxAttempts: num(row.max_attempts),
    availableAt: num(row.available_at),
    leaseExpiresAt: row.lease_expires_at == null ? null : num(row.lease_expires_at),
    workerId: strOrNull(row.worker_id),
    cancelRequested: num(row.cancel_requested) === 1,
    lastError: strOrNull(row.last_error),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
  };
}

function toRunEvent(row: Record<string, unknown>): RunEventDTO {
  return {
    id: num(row.id),
    projectId: str(row.project_id),
    runId: strOrNull(row.run_id),
    type: str(row.type),
    payload: str(row.payload),
    createdAt: num(row.created_at),
  };
}

function toCreditLedger(row: Record<string, unknown>): CreditLedgerDTO {
  return {
    id: str(row.id),
    owner: str(row.owner),
    type: str(row.type) as CreditLedgerType,
    amount: num(row.amount),
    balanceAfter: num(row.balance_after),
    refId: str(row.ref_id),
    metaJson: strOrNull(row.meta_json),
    createdAt: num(row.created_at),
  };
}

function toAnalyticsEvent(row: Record<string, unknown>): AnalyticsEventDTO {
  return {
    id: str(row.id),
    name: str(row.name),
    owner: str(row.owner),
    day: str(row.day),
    createdAt: num(row.created_at),
  };
}

function buildSet(patch: UpdateProjectPatch, now: number): { sets: string[]; values: unknown[] } {
  const sets: string[] = [];
  const values: unknown[] = [];
  const add = (col: string, v: unknown) => {
    values.push(v);
    sets.push(`${col} = $${values.length}`);
  };
  if (patch.title !== undefined) add('title', patch.title);
  if (patch.status !== undefined) add('status', patch.status);
  if (patch.currentVersionId !== undefined) add('current_version_id', patch.currentVersionId);
  if (patch.activeRunId !== undefined) add('active_run_id', patch.activeRunId);
  if (patch.publishMode !== undefined) add('publish_mode', patch.publishMode);
  if (patch.publishedVersionId !== undefined) add('published_version_id', patch.publishedVersionId);
  values.push(now);
  sets.push(`updated_at = $${values.length}`);
  return { sets, values };
}

export function createPgStore(client: PgQueryable, options: { autoSchema?: boolean } = {}): Store {
  const autoSchema = options.autoSchema !== false;
  let schemaPromise: Promise<void> | null = null;
  const ready = (): Promise<void> => {
    if (!schemaPromise) {
      schemaPromise = (async () => {
        if (autoSchema) {
          await migratePg(client);
          return;
        }
        // 运行时不自动建表：只校验 schema 版本
        try {
          const res = await client.query('SELECT version FROM schema_migrations WHERE version = $1', [
            MIGRATION_VERSION,
          ]);
          if (res.rows.length === 0) throw new Error('schema version missing');
        } catch {
          throw new Error('数据库未迁移：请先执行 pnpm db:migrate（生产禁止自动建表）');
        }
      })().catch((err) => {
        schemaPromise = null;
        throw err;
      });
    }
    return schemaPromise;
  };

  const api: Store = {
    async createProject(input: CreateProjectInput): Promise<ProjectDTO> {
      await ready();
      const now = input.now ?? Date.now();
      await client.query(
        `INSERT INTO projects (id, slug, owner, is_seed, title, initial_prompt, status, current_version_id, active_run_id, publish_mode, published_version_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, 'latest', NULL, $9, $10)`,
        [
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
        ],
      );
      return (await api.getProject(input.id))!;
    },

    async getProject(id: string): Promise<ProjectDTO | null> {
      await ready();
      const res = await client.query(`${PROJECT_SELECT} WHERE p.id = $1`, [id]);
      return res.rows[0] ? toProject(res.rows[0]) : null;
    },

    async getProjectBySlug(slug: string): Promise<ProjectDTO | null> {
      await ready();
      const res = await client.query(`${PROJECT_SELECT} WHERE p.slug = $1`, [slug]);
      return res.rows[0] ? toProject(res.rows[0]) : null;
    },

    async updateProject(id: string, patch: UpdateProjectPatch, now = Date.now()): Promise<void> {
      await ready();
      const { sets, values } = buildSet(patch, now);
      values.push(id);
      await client.query(`UPDATE projects SET ${sets.join(', ')} WHERE id = $${values.length}`, values);
    },

    async casUpdateProject(
      id: string,
      expect: CasExpectation,
      patch: UpdateProjectPatch,
      now = Date.now(),
    ): Promise<boolean> {
      await ready();
      const { sets, values } = buildSet(patch, now);
      const where: string[] = [
        'id = $' +
          (() => {
            values.push(id);
            return values.length;
          })(),
      ];
      if (expect.status !== undefined) {
        values.push(expect.status);
        where.push(`status = $${values.length}`);
      }
      if (expect.activeRunId !== undefined) {
        if (expect.activeRunId === null) where.push('active_run_id IS NULL');
        else {
          values.push(expect.activeRunId);
          where.push(`active_run_id = $${values.length}`);
        }
      }
      const res = await client.query(`UPDATE projects SET ${sets.join(', ')} WHERE ${where.join(' AND ')}`, values);
      return Number(res.rowCount ?? res.rows.length ?? 0) > 0;
    },

    async deleteProject(id: string): Promise<void> {
      await ready();
      await client.query('DELETE FROM messages WHERE project_id = $1', [id]);
      await client.query('DELETE FROM versions WHERE project_id = $1', [id]);
      await client.query('DELETE FROM plans WHERE project_id = $1', [id]);
      await client.query('DELETE FROM runs WHERE project_id = $1', [id]);
      await client.query('DELETE FROM jobs WHERE project_id = $1', [id]);
      await client.query('DELETE FROM run_events WHERE project_id = $1', [id]);
      await client.query('DELETE FROM projects WHERE id = $1', [id]);
    },

    async listProjectsByOwner(owner: string, limit = 50): Promise<ProjectDTO[]> {
      await ready();
      const res = await client.query(
        `${PROJECT_SELECT} WHERE p.owner = $1 AND p.is_seed = 0 ORDER BY p.updated_at DESC LIMIT $2`,
        [owner, limit],
      );
      return res.rows.map(toProject);
    },

    async listSeedProjects(limit = 12): Promise<ProjectDTO[]> {
      await ready();
      const res = await client.query(`${PROJECT_SELECT} WHERE p.is_seed = 1 ORDER BY p.updated_at DESC LIMIT $1`, [
        limit,
      ]);
      return res.rows.map(toProject);
    },

    async reapStaleProjects(
      staleBefore: number,
      now = Date.now(),
    ): Promise<{ id: string; owner: string; runId: string | null }[]> {
      await ready();
      const res = await client.query(
        `SELECT id, owner, status, active_run_id FROM projects WHERE status IN ('planning','building','verifying','healing') AND updated_at < $1`,
        [staleBefore],
      );
      const reaped: { id: string; owner: string; runId: string | null }[] = [];
      for (const r of res.rows) {
        const upd = await client.query(
          `UPDATE projects SET status = 'error', active_run_id = NULL, updated_at = $1 WHERE id = $2 AND status = $3 AND updated_at < $4`,
          [now, str(r.id), str(r.status), staleBefore],
        );
        if (Number(upd.rowCount ?? 0) > 0) {
          reaped.push({ id: str(r.id), owner: str(r.owner), runId: strOrNull(r.active_run_id) });
        }
      }
      return reaped;
    },

    async expirePendingPlans(now = Date.now()): Promise<{ id: string; owner: string }[]> {
      await ready();
      const res = await client.query(
        `SELECT DISTINCT p.id AS id, p.owner AS owner FROM projects p
         JOIN plans pl ON pl.project_id = p.id AND pl.status = 'draft'
         WHERE p.status = 'awaiting_approval' AND pl.expires_at < $1`,
        [now],
      );
      const expired: { id: string; owner: string }[] = [];
      for (const r of res.rows) {
        const upd = await client.query(
          `UPDATE projects SET status = 'error', active_run_id = NULL, updated_at = $1 WHERE id = $2 AND status = 'awaiting_approval'`,
          [now, str(r.id)],
        );
        if (Number(upd.rowCount ?? 0) > 0) {
          await client.query(`UPDATE plans SET status = 'expired' WHERE project_id = $1 AND status = 'draft'`, [
            str(r.id),
          ]);
          expired.push({ id: str(r.id), owner: str(r.owner) });
        }
      }
      return expired;
    },

    async addMessage(input: AddMessageInput): Promise<MessageDTO> {
      await ready();
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      const versionId = input.versionId ?? null;
      await client.query(
        `INSERT INTO messages (id, project_id, role, kind, content, version_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, input.projectId, input.role, input.kind, input.content, versionId, now],
      );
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
      await ready();
      const res = await client.query('SELECT * FROM messages WHERE project_id = $1 ORDER BY created_at ASC, id ASC', [
        projectId,
      ]);
      return res.rows.map(toMessage);
    },

    async addVersion(input: AddVersionInput): Promise<VersionMetaDTO> {
      await ready();
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      await client.query(
        `INSERT INTO versions (id, project_id, number, kind, html, files_json, summary, plan_json, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at)
         SELECT $1, $2, COALESCE(MAX(number), 0) + 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13 FROM versions WHERE project_id = $2`,
        [
          id,
          input.projectId,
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
        ],
      );
      return (await api.getVersionMeta(id))!;
    },

    async getVersion(id: string): Promise<VersionDTO | null> {
      await ready();
      const res = await client.query('SELECT * FROM versions WHERE id = $1', [id]);
      const row = res.rows[0];
      return row ? { ...toVersionMeta(row), html: str(row.html), files: parseFilesJson(row.files_json) } : null;
    },

    async getVersionMeta(id: string): Promise<VersionMetaDTO | null> {
      await ready();
      const res = await client.query(`SELECT ${VERSION_META_COLUMNS} FROM versions WHERE id = $1`, [id]);
      return res.rows[0] ? toVersionMeta(res.rows[0]) : null;
    },

    async listVersions(projectId: string): Promise<VersionMetaDTO[]> {
      await ready();
      const res = await client.query(
        `SELECT ${VERSION_META_COLUMNS} FROM versions WHERE project_id = $1 ORDER BY number ASC`,
        [projectId],
      );
      return res.rows.map(toVersionMeta);
    },

    async setVersionVerification(versionId: string, verification: VersionVerification | null): Promise<boolean> {
      await ready();
      const res = await client.query('UPDATE versions SET verify_json = $2 WHERE id = $1', [
        versionId,
        verification ? JSON.stringify(verification) : null,
      ]);
      return (res.rowCount ?? 0) === 1;
    },

    async hasHealChild(versionId: string): Promise<boolean> {
      await ready();
      const res = await client.query(`SELECT 1 AS hit FROM versions WHERE parent_id = $1 AND kind = 'heal' LIMIT 1`, [
        versionId,
      ]);
      return res.rows.length > 0;
    },

    async createPlan(input: CreatePlanInput): Promise<PlanDTO> {
      await ready();
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      await client.query(
        `INSERT INTO plans (id, project_id, version, status, content_json, edited_by_user, created_at, approved_at, expires_at)
         SELECT $1, $2, COALESCE(MAX(version), 0) + 1, 'draft', $3, 0, $4, NULL, $5 FROM plans WHERE project_id = $2`,
        [id, input.projectId, JSON.stringify(input.plan), now, input.expiresAt],
      );
      return (await api.getPlan(id))!;
    },

    async getPlan(id: string): Promise<PlanDTO | null> {
      await ready();
      const res = await client.query('SELECT * FROM plans WHERE id = $1', [id]);
      return res.rows[0] ? toPlan(res.rows[0]) : null;
    },

    async getLatestPlan(projectId: string): Promise<PlanDTO | null> {
      await ready();
      const res = await client.query('SELECT * FROM plans WHERE project_id = $1 ORDER BY version DESC LIMIT 1', [
        projectId,
      ]);
      return res.rows[0] ? toPlan(res.rows[0]) : null;
    },

    async listPlans(projectId: string): Promise<PlanDTO[]> {
      await ready();
      const res = await client.query('SELECT * FROM plans WHERE project_id = $1 ORDER BY version ASC', [projectId]);
      return res.rows.map(toPlan);
    },

    async updatePlan(id: string, patch: UpdatePlanPatch): Promise<void> {
      await ready();
      const sets: string[] = [];
      const values: unknown[] = [];
      const add = (col: string, v: unknown) => {
        values.push(v);
        sets.push(`${col} = $${values.length}`);
      };
      if (patch.status !== undefined) add('status', patch.status);
      if (patch.plan !== undefined) add('content_json', JSON.stringify(patch.plan));
      if (patch.editedByUser !== undefined) add('edited_by_user', patch.editedByUser ? 1 : 0);
      if (patch.approvedAt !== undefined) add('approved_at', patch.approvedAt);
      if (sets.length === 0) return;
      values.push(id);
      await client.query(`UPDATE plans SET ${sets.join(', ')} WHERE id = $${values.length}`, values);
    },

    async supersedePlans(projectId: string): Promise<void> {
      await ready();
      await client.query(
        `UPDATE plans SET status = 'superseded' WHERE project_id = $1 AND status IN ('draft','approved','edited')`,
        [projectId],
      );
    },

    async addRun(input: AddRunInput): Promise<RunDTO> {
      await ready();
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      const row: RunDTO = {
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
      await client.query(
        `INSERT INTO runs (id, project_id, run_id, kind, agent, tool, status, model, prompt_version, prompt_tokens, completion_tokens, cost_est, duration_ms, ttft_ms, error_code, meta_json, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [
          row.id,
          row.projectId,
          row.runId,
          row.kind,
          row.agent,
          row.tool,
          row.status,
          row.model,
          row.promptVersion,
          row.promptTokens,
          row.completionTokens,
          row.costEst,
          row.durationMs,
          row.ttftMs,
          row.errorCode,
          row.metaJson,
          row.createdAt,
        ],
      );
      return row;
    },

    async listRuns(opts: { limit?: number; projectId?: string; runId?: string } = {}): Promise<RunDTO[]> {
      await ready();
      const where: string[] = [];
      const values: unknown[] = [];
      if (opts.projectId) {
        values.push(opts.projectId);
        where.push(`project_id = $${values.length}`);
      }
      if (opts.runId) {
        values.push(opts.runId);
        where.push(`run_id = $${values.length}`);
      }
      values.push(opts.limit ?? 200);
      const res = await client.query(
        `SELECT * FROM runs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC LIMIT $${values.length}`,
        values,
      );
      return res.rows.map(toRun);
    },

    async getLatestRunId(projectId: string): Promise<string | null> {
      await ready();
      const res = await client.query(
        'SELECT run_id FROM runs WHERE project_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1',
        [projectId],
      );
      return res.rows[0] ? str(res.rows[0].run_id) : null;
    },

    async consumeQuota(owner: string, limitPerDay: number, now = Date.now()): Promise<QuotaResult> {
      await ready();
      const day = dayKey(now);
      await client.query(
        `INSERT INTO quotas (owner, day, used, limit_value, updated_at) VALUES ($1, $2, 0, $3, $4)
         ON CONFLICT (owner, day) DO UPDATE SET limit_value = EXCLUDED.limit_value, updated_at = EXCLUDED.updated_at`,
        [owner, day, limitPerDay, now],
      );
      const upd = await client.query(
        'UPDATE quotas SET used = used + 1, updated_at = $4 WHERE owner = $1 AND day = $2 AND used < $3',
        [owner, day, limitPerDay, now],
      );
      const row = await client.query('SELECT used, limit_value FROM quotas WHERE owner = $1 AND day = $2', [
        owner,
        day,
      ]);
      return {
        ok: Number(upd.rowCount ?? 0) > 0,
        used: num(row.rows[0]?.used ?? 0),
        limit: num(row.rows[0]?.limit_value ?? limitPerDay),
      };
    },

    async refundQuota(owner: string, now = Date.now()): Promise<void> {
      await ready();
      const day = dayKey(now);
      await client.query(
        'UPDATE quotas SET used = CASE WHEN used > 0 THEN used - 1 ELSE 0 END, updated_at = $3 WHERE owner = $1 AND day = $2',
        [owner, day, now],
      );
    },

    async getIdempotency(owner: string, key: string): Promise<IdempotencyRecord | null> {
      await ready();
      const res = await client.query('SELECT * FROM idempotency_keys WHERE owner = $1 AND key = $2', [owner, key]);
      return res.rows[0] ? toIdem(res.rows[0]) : null;
    },

    async insertIdempotency(record: IdempotencyRecord): Promise<boolean> {
      await ready();
      const res = await client.query(
        `INSERT INTO idempotency_keys (owner, key, endpoint, request_hash, resource_id, response_status, response_body, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (owner, key) DO NOTHING`,
        [
          record.owner,
          record.key,
          record.endpoint,
          record.requestHash,
          record.resourceId,
          record.responseStatus,
          record.responseBody,
          record.createdAt,
        ],
      );
      return Number(res.rowCount ?? 0) > 0;
    },

    async deleteIdempotency(owner: string, key: string): Promise<void> {
      await ready();
      await client.query('DELETE FROM idempotency_keys WHERE owner = $1 AND key = $2', [owner, key]);
    },

    // ─── 基础设施：任务队列 ─────────────────────────────────────────────────────
    async enqueueJob(input: EnqueueJobInput): Promise<JobDTO> {
      await ready();
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      await client.query(
        `INSERT INTO jobs (id, project_id, run_id, kind, payload_json, status, attempts, max_attempts, available_at, lease_expires_at, worker_id, cancel_requested, last_error, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,'queued',0,$6,$7,NULL,NULL,0,NULL,$8,$9)`,
        [
          id,
          input.projectId,
          input.runId,
          input.kind,
          JSON.stringify(input.payload ?? {}),
          Math.max(1, input.maxAttempts ?? 2),
          input.availableAt ?? now,
          now,
          now,
        ],
      );
      return (await api.getJob(id))!;
    },

    async claimJob(input: ClaimJobInput): Promise<JobDTO | null> {
      await ready();
      const now = input.now ?? Date.now();
      const leaseExpires = now + input.leaseMs;
      await client.query(
        `UPDATE jobs SET status = CASE WHEN cancel_requested = 1 THEN 'cancelled' ELSE 'failed' END,
           lease_expires_at = NULL,
           last_error = CASE WHEN cancel_requested = 1 THEN COALESCE(last_error, 'cancelled') ELSE COALESCE(last_error, 'lease expired') END,
           updated_at = $1
         WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < $2
           AND (cancel_requested = 1 OR attempts >= max_attempts)`,
        [now, now],
      );
      const res = await client.query(
        `UPDATE jobs SET status = 'running', attempts = attempts + 1, worker_id = $1, lease_expires_at = $2, updated_at = $3
         WHERE id = (
           SELECT id FROM jobs
           WHERE (status = 'queued' AND available_at <= $4)
              OR (status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < $5 AND attempts < max_attempts)
           ORDER BY created_at ASC, id ASC LIMIT 1 FOR UPDATE SKIP LOCKED
         )
         RETURNING *`,
        [input.workerId, leaseExpires, now, now, now],
      );
      return res.rows[0] ? toJob(res.rows[0]) : null;
    },

    async heartbeatJob(
      id: string,
      workerId: string,
      leaseMs: number,
      now = Date.now(),
    ): Promise<{ ok: boolean; cancelRequested: boolean }> {
      await ready();
      const res = await client.query(
        `UPDATE jobs SET lease_expires_at = $1, updated_at = $2 WHERE id = $3 AND worker_id = $4 AND status = 'running'`,
        [now + leaseMs, now, id, workerId],
      );
      if (Number(res.rowCount ?? 0) === 0) return { ok: false, cancelRequested: true };
      const row = await client.query('SELECT cancel_requested FROM jobs WHERE id = $1', [id]);
      return { ok: true, cancelRequested: num(row.rows[0]?.cancel_requested) === 1 };
    },

    async completeJob(
      id: string,
      workerId: string,
      status: 'succeeded' | 'failed' | 'cancelled',
      lastError: string | null = null,
      now = Date.now(),
    ): Promise<boolean> {
      await ready();
      const res = await client.query(
        `UPDATE jobs SET status = $1, last_error = $2, lease_expires_at = NULL, updated_at = $3
         WHERE id = $4 AND worker_id = $5 AND status = 'running'`,
        [status, lastError, now, id, workerId],
      );
      return Number(res.rowCount ?? 0) > 0;
    },

    async getJob(id: string): Promise<JobDTO | null> {
      await ready();
      const res = await client.query('SELECT * FROM jobs WHERE id = $1', [id]);
      return res.rows[0] ? toJob(res.rows[0]) : null;
    },

    async listJobs(
      opts: { projectId?: string; runId?: string; status?: JobStatus; limit?: number } = {},
    ): Promise<JobDTO[]> {
      await ready();
      const where: string[] = [];
      const values: unknown[] = [];
      if (opts.projectId) {
        values.push(opts.projectId);
        where.push(`project_id = $${values.length}`);
      }
      if (opts.runId) {
        values.push(opts.runId);
        where.push(`run_id = $${values.length}`);
      }
      if (opts.status) {
        values.push(opts.status);
        where.push(`status = $${values.length}`);
      }
      values.push(Math.min(1000, Math.max(1, opts.limit ?? 100)));
      const res = await client.query(
        `SELECT * FROM jobs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC LIMIT $${values.length}`,
        values,
      );
      return res.rows.map(toJob);
    },

    async requestCancelJob(projectId: string, runId: string, now = Date.now()): Promise<number> {
      await ready();
      const res = await client.query(
        `UPDATE jobs SET cancel_requested = 1, updated_at = $1
         WHERE project_id = $2 AND run_id = $3 AND status IN ('queued','running') AND cancel_requested = 0`,
        [now, projectId, runId],
      );
      return Number(res.rowCount ?? 0);
    },

    // ─── 基础设施：可回放 SSE 事件日志 ──────────────────────────────────────────
    async appendRunEvent(input: AppendRunEventInput): Promise<RunEventDTO> {
      await ready();
      const now = input.now ?? Date.now();
      const res = await client.query(
        `INSERT INTO run_events (project_id, run_id, type, payload, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [input.projectId, input.runId ?? null, input.type, input.payload, now],
      );
      return toRunEvent(res.rows[0]);
    },

    async listRunEvents(opts: {
      projectId: string;
      runId?: string;
      afterId?: number;
      limit?: number;
    }): Promise<RunEventDTO[]> {
      await ready();
      const where = ['project_id = $1'];
      const values: unknown[] = [opts.projectId];
      if (opts.runId) {
        values.push(opts.runId);
        where.push(`run_id = $${values.length}`);
      }
      if (opts.afterId !== undefined) {
        values.push(opts.afterId);
        where.push(`id > $${values.length}`);
      }
      values.push(Math.min(1000, Math.max(1, opts.limit ?? 200)));
      const res = await client.query(
        `SELECT * FROM run_events WHERE ${where.join(' AND ')} ORDER BY id ASC LIMIT $${values.length}`,
        values,
      );
      return res.rows.map(toRunEvent);
    },

    async getLatestRunEventId(projectId: string): Promise<number> {
      await ready();
      const res = await client.query('SELECT COALESCE(MAX(id), 0) AS id FROM run_events WHERE project_id = $1', [
        projectId,
      ]);
      return num(res.rows[0]?.id ?? 0);
    },

    async getFirstRunEventId(projectId: string, runId: string): Promise<number | null> {
      await ready();
      const res = await client.query('SELECT MIN(id) AS id FROM run_events WHERE project_id = $1 AND run_id = $2', [
        projectId,
        runId,
      ]);
      const id = res.rows[0]?.id;
      return id == null ? null : num(id);
    },

    async pruneRunEvents(before: number): Promise<number> {
      await ready();
      const res = await client.query('DELETE FROM run_events WHERE created_at < $1', [before]);
      return Number(res.rowCount ?? 0);
    },

    // ─── 基础设施：固定窗口限流桶（DB 计数，多实例一致）────────────────────────────
    async hitRateLimit(bucket: string, resetAt: number, now = Date.now()): Promise<{ count: number; resetAt: number }> {
      await ready();
      const res = await client.query(
        `INSERT INTO rate_limits (bucket, count, reset_at, updated_at) VALUES ($1, 1, $2, $3)
         ON CONFLICT (bucket) DO UPDATE SET count = rate_limits.count + 1, updated_at = EXCLUDED.updated_at
         RETURNING count, reset_at`,
        [bucket, resetAt, now],
      );
      return { count: num(res.rows[0]?.count), resetAt: num(res.rows[0]?.reset_at) };
    },

    async pruneRateLimits(before: number): Promise<number> {
      await ready();
      const res = await client.query('DELETE FROM rate_limits WHERE reset_at < $1', [before]);
      return Number(res.rowCount ?? 0);
    },

    // ─── 商业化：积分钱包 / 账本（Phase 1）──────────────────────────────────────
    async getCreditBalance(owner: string): Promise<number> {
      await ready();
      const res = await client.query('SELECT balance FROM wallets WHERE owner = $1', [owner]);
      return num(res.rows[0]?.balance ?? 0);
    },

    async getCreditEntry(owner: string, type: CreditLedgerType, refId: string): Promise<CreditLedgerDTO | null> {
      await ready();
      const res = await client.query('SELECT * FROM credit_ledger WHERE owner = $1 AND type = $2 AND ref_id = $3', [
        owner,
        type,
        refId,
      ]);
      return res.rows[0] ? toCreditLedger(res.rows[0]) : null;
    },

    async applyCreditEntry(input: ApplyCreditEntryInput): Promise<ApplyCreditEntryResult> {
      await ready();
      const now = input.now ?? Date.now();
      const id = input.id ?? crypto.randomUUID();
      const amount = Math.trunc(input.amount);
      const preRes = await client.query('SELECT * FROM credit_ledger WHERE owner = $1 AND type = $2 AND ref_id = $3', [
        input.owner,
        input.type,
        input.refId,
      ]);
      if (preRes.rows[0]) {
        return {
          ok: true,
          applied: false,
          duplicate: true,
          entry: toCreditLedger(preRes.rows[0]),
          balance: await api.getCreditBalance(input.owner),
        };
      }
      await client.query(
        'INSERT INTO wallets (owner, balance, updated_at) VALUES ($1, 0, $2) ON CONFLICT (owner) DO NOTHING',
        [input.owner, now],
      );
      try {
        const res = await client.query(
          `WITH upd AS (
             UPDATE wallets SET balance = balance + $1, updated_at = $2
             WHERE owner = $3 AND balance + $1 >= 0
             RETURNING balance
           )
           INSERT INTO credit_ledger (id, owner, type, amount, balance_after, ref_id, meta_json, created_at)
           SELECT $4, $3, $5, $1, upd.balance, $6, $7, $2 FROM upd
           RETURNING *`,
          [amount, now, input.owner, id, input.type, input.refId, input.metaJson ?? null],
        );
        if (res.rows[0]) {
          const entry = toCreditLedger(res.rows[0]);
          return { ok: true, applied: true, duplicate: false, entry, balance: entry.balanceAfter };
        }
        return {
          ok: false,
          applied: false,
          duplicate: false,
          entry: null,
          balance: await api.getCreditBalance(input.owner),
        };
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code === '23505') {
          const dup = await api.getCreditEntry(input.owner, input.type, input.refId);
          if (dup) {
            return {
              ok: true,
              applied: false,
              duplicate: true,
              entry: dup,
              balance: await api.getCreditBalance(input.owner),
            };
          }
        }
        throw err;
      }
    },

    async listCreditLedger(owner: string, limit = 50): Promise<CreditLedgerDTO[]> {
      await ready();
      const res = await client.query(
        'SELECT * FROM credit_ledger WHERE owner = $1 ORDER BY created_at DESC, id DESC LIMIT $2',
        [owner, Math.min(500, Math.max(1, limit))],
      );
      return res.rows.map(toCreditLedger);
    },

    // ─── 产品埋点：消费 token 动作的 PV / UV（ADR-005）────────────────────────────
    async insertAnalyticsEvent(input: AnalyticsEventInput): Promise<AnalyticsEventDTO> {
      await ready();
      const now = input.now ?? Date.now();
      const id = input.id ?? crypto.randomUUID();
      const day = input.day ?? dayKey(now);
      const res = await client.query(
        `INSERT INTO analytics_events (id, name, owner, day, created_at)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [id, input.name, input.owner, day, now],
      );
      return toAnalyticsEvent(res.rows[0]);
    },

    async getActionAnalytics(opts: {
      today: string;
      sinceDay: string;
      actions: readonly string[];
    }): Promise<ActionAnalyticsResult> {
      await ready();
      const actions = [...new Set(opts.actions)].filter(Boolean);
      const zero = { todayPv: 0, todayUv: 0, rangePv: 0, rangeUv: 0, totalPv: 0, totalUv: 0 };
      if (actions.length === 0) return { rows: [], overall: zero };
      const placeholders = actions.map((_, i) => `$${i + 3}`).join(',');
      const metrics = `
        SUM(CASE WHEN day = $1 THEN 1 ELSE 0 END) AS today_pv,
        COUNT(DISTINCT CASE WHEN day = $1 THEN owner END) AS today_uv,
        SUM(CASE WHEN day >= $2 THEN 1 ELSE 0 END) AS range_pv,
        COUNT(DISTINCT CASE WHEN day >= $2 THEN owner END) AS range_uv,
        COUNT(*) AS total_pv,
        COUNT(DISTINCT owner) AS total_uv`;
      const params = [opts.today, opts.sinceDay, ...actions];
      const mapMetrics = (r: Record<string, unknown> | undefined) => ({
        todayPv: num(r?.today_pv ?? 0),
        todayUv: num(r?.today_uv ?? 0),
        rangePv: num(r?.range_pv ?? 0),
        rangeUv: num(r?.range_uv ?? 0),
        totalPv: num(r?.total_pv ?? 0),
        totalUv: num(r?.total_uv ?? 0),
      });
      const grouped = await client.query(
        `SELECT name AS action, ${metrics}
         FROM analytics_events WHERE name IN (${placeholders})
         GROUP BY name ORDER BY name ASC`,
        params,
      );
      const rows: ActionAnalyticsRow[] = grouped.rows.map((r) => ({
        action: str(r.action),
        ...mapMetrics(r),
      }));
      const overallRes = await client.query(
        `SELECT ${metrics} FROM analytics_events WHERE name IN (${placeholders})`,
        params,
      );
      return { rows, overall: mapMetrics(overallRes.rows[0]) };
    },

    async pruneAnalyticsEvents(before: number): Promise<number> {
      await ready();
      const res = await client.query('DELETE FROM analytics_events WHERE created_at < $1', [before]);
      return Number(res.rowCount ?? 0);
    },

    async ping(): Promise<void> {
      await ready();
      await client.query('SELECT 1');
    },
  };

  return api;
}
