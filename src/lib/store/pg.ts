import type {
  AddMessageInput,
  AddVersionInput,
  CreateProjectInput,
  Store,
  UpdateProjectPatch,
} from './types.ts';
import type {
  MessageDTO,
  MessageKind,
  MessageRole,
  ProjectDTO,
  ProjectStatus,
  VersionDTO,
  VersionKind,
  VersionMetaDTO,
} from '../types.ts';

/** 只依赖 query 的最小客户端接口：`pg.Pool` 与 `@electric-sql/pglite` 都满足（测试用 PGlite 跑真实 Postgres SQL） */
export interface PgQueryable {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

const PG_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    owner TEXT NOT NULL,
    is_seed INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL,
    initial_prompt TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ready',
    current_version_id TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  )`,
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
];

export async function ensurePgSchema(client: PgQueryable): Promise<void> {
  for (const statement of PG_SCHEMA_STATEMENTS) {
    await client.query(statement);
  }
}

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0));
const str = (v: unknown): string => (v == null ? '' : String(v));
const strOrNull = (v: unknown): string | null => (v == null ? null : String(v));

const PROJECT_SELECT = `
  SELECT p.*, (SELECT COUNT(*) FROM versions v WHERE v.project_id = p.id) AS version_count
  FROM projects p
`;

const VERSION_META_COLUMNS = `id, project_id, number, kind, summary, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at`;

function toProject(row: Record<string, unknown>): ProjectDTO {
  return {
    id: str(row.id),
    slug: str(row.slug),
    owner: str(row.owner),
    title: str(row.title),
    initialPrompt: str(row.initial_prompt),
    status: str(row.status) as ProjectStatus,
    currentVersionId: strOrNull(row.current_version_id),
    isSeed: num(row.is_seed) === 1,
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    versionCount: num(row.version_count ?? 0),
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

/**
 * PostgreSQL 仓储实现。
 * - 占位符统一 `$n`；BIGINT 时间戳在驱动层可能是 string，统一 Number() 归一化
 * - 首次使用自动建表（后续请求复用同一个 promise）
 * - 版本号通过单条 INSERT ... SELECT COALESCE(MAX(number),0)+1 原子计算
 */
export function createPgStore(client: PgQueryable, options: { skipSchema?: boolean } = {}): Store {
  let schemaPromise: Promise<void> | null = null;
  const ready = (): Promise<void> => {
    if (options.skipSchema) return Promise.resolve();
    if (!schemaPromise) {
      schemaPromise = ensurePgSchema(client).catch((err) => {
        schemaPromise = null; // 允许下次重试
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
        `INSERT INTO projects (id, slug, owner, is_seed, title, initial_prompt, status, current_version_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9)`,
        [
          input.id,
          input.slug,
          input.owner,
          input.isSeed ? 1 : 0,
          input.title,
          input.initialPrompt,
          input.status ?? 'generating',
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
      const sets: string[] = [];
      const values: unknown[] = [];
      if (patch.title !== undefined) {
        values.push(patch.title);
        sets.push(`title = $${values.length}`);
      }
      if (patch.status !== undefined) {
        values.push(patch.status);
        sets.push(`status = $${values.length}`);
      }
      if (patch.currentVersionId !== undefined) {
        values.push(patch.currentVersionId);
        sets.push(`current_version_id = $${values.length}`);
      }
      if (sets.length === 0) return;
      values.push(now);
      sets.push(`updated_at = $${values.length}`);
      values.push(id);
      await client.query(`UPDATE projects SET ${sets.join(', ')} WHERE id = $${values.length}`, values);
    },

    async deleteProject(id: string): Promise<void> {
      await ready();
      await client.query('DELETE FROM messages WHERE project_id = $1', [id]);
      await client.query('DELETE FROM versions WHERE project_id = $1', [id]);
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
      const res = await client.query(
        `${PROJECT_SELECT} WHERE p.is_seed = 1 ORDER BY p.updated_at DESC LIMIT $1`,
        [limit],
      );
      return res.rows.map(toProject);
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
      const res = await client.query(
        'SELECT * FROM messages WHERE project_id = $1 ORDER BY created_at ASC, id ASC',
        [projectId],
      );
      return res.rows.map(toMessage);
    },

    async addVersion(input: AddVersionInput): Promise<VersionMetaDTO> {
      await ready();
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      await client.query(
        `INSERT INTO versions (id, project_id, number, kind, html, summary, plan_json, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at)
         SELECT $1, $2, COALESCE(MAX(number), 0) + 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
         FROM versions WHERE project_id = $2`,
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
      if (!row) return null;
      return { ...toVersionMeta(row), html: str(row.html) };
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
      const res = await client.query(
        `SELECT 1 AS hit FROM versions WHERE parent_id = $1 AND kind = 'heal' LIMIT 1`,
        [versionId],
      );
      return res.rows.length > 0;
    },

    async ping(): Promise<void> {
      await ready();
      await client.query('SELECT 1');
    },
  };

  return api;
}
