import type {
  AddMessageInput,
  AddRunInput,
  AddVersionInput,
  CasExpectation,
  CreatePlanInput,
  CreateProjectInput,
  IdempotencyRecord,
  QuotaResult,
  Store,
  UpdatePlanPatch,
  UpdateProjectPatch,
} from './types.ts';
import { dayKey } from './types.ts';
import type {
  AgentId,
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
  RunKind,
  RunStatus,
  ToolName,
  VersionDTO,
  VersionKind,
  VersionMetaDTO,
} from '../types.ts';

/** 只依赖 query 的最小客户端接口：`pg.Pool` 与 `@electric-sql/pglite` 都满足 */
export interface PgQueryable {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export const MIGRATION_VERSION = '001_v1_0';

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
    summary TEXT NOT NULL DEFAULT '',
    plan_json TEXT,
    model TEXT NOT NULL DEFAULT '',
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    parent_id TEXT,
    created_at BIGINT NOT NULL
  )`,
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
const VERSION_META_COLUMNS = `id, project_id, number, kind, summary, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at`;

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
  };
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

    async reapStaleProjects(staleBefore: number, now = Date.now()): Promise<{ id: string; owner: string }[]> {
      await ready();
      const res = await client.query(
        `SELECT id, owner, status FROM projects WHERE status IN ('planning','building','verifying','healing') AND updated_at < $1`,
        [staleBefore],
      );
      const reaped: { id: string; owner: string }[] = [];
      for (const r of res.rows) {
        const upd = await client.query(
          `UPDATE projects SET status = 'error', active_run_id = NULL, updated_at = $1 WHERE id = $2 AND status = $3 AND updated_at < $4`,
          [now, str(r.id), str(r.status), staleBefore],
        );
        if (Number(upd.rowCount ?? 0) > 0) reaped.push({ id: str(r.id), owner: str(r.owner) });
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
        `INSERT INTO versions (id, project_id, number, kind, html, summary, plan_json, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at)
         SELECT $1, $2, COALESCE(MAX(number), 0) + 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12 FROM versions WHERE project_id = $2`,
        [
          id,
          input.projectId,
          input.kind,
          input.html,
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
      return row ? { ...toVersionMeta(row), html: str(row.html) } : null;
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

    async ping(): Promise<void> {
      await ready();
      await client.query('SELECT 1');
    },
  };

  return api;
}
