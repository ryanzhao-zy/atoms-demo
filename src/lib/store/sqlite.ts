import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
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

export type SqliteDb = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  owner TEXT NOT NULL,
  is_seed INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  initial_prompt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ready',
  current_version_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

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
`;

export function openSqlite(file: string): SqliteDb {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }
  const db = new DatabaseSync(file);
  if (file !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA busy_timeout = 3000;');
  db.exec(SCHEMA);
  return db;
}

interface ProjectRow {
  id: string;
  slug: string;
  owner: string;
  is_seed: number;
  title: string;
  initial_prompt: string;
  status: string;
  current_version_id: string | null;
  created_at: number;
  updated_at: number;
  version_count?: number;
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
  summary: string;
  plan_json?: string | null;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  duration_ms: number;
  parent_id: string | null;
  created_at: number;
}

const PROJECT_SELECT = `
  SELECT p.*, (SELECT COUNT(*) FROM versions v WHERE v.project_id = p.id) AS version_count
  FROM projects p
`;

function toProject(row: ProjectRow): ProjectDTO {
  return {
    id: row.id,
    slug: row.slug,
    owner: row.owner,
    title: row.title,
    initialPrompt: row.initial_prompt,
    status: row.status as ProjectStatus,
    currentVersionId: row.current_version_id,
    isSeed: row.is_seed === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    versionCount: row.version_count ?? 0,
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
  };
}

export function createSqliteStore(db: SqliteDb): Store {
  const api: Store = {
    async createProject(input: CreateProjectInput): Promise<ProjectDTO> {
      const now = input.now ?? Date.now();
      db.prepare(
        `INSERT INTO projects (id, slug, owner, is_seed, title, initial_prompt, status, current_version_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      ).run(
        input.id,
        input.slug,
        input.owner,
        input.isSeed ? 1 : 0,
        input.title,
        input.initialPrompt,
        input.status ?? 'generating',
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

    async updateProject(id: string, patch: UpdateProjectPatch, now = Date.now()): Promise<void> {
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
      if (sets.length === 0) return;
      sets.push('updated_at = ?');
      values.push(now);
      values.push(id);
      db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    },

    async deleteProject(id: string): Promise<void> {
      db.prepare('DELETE FROM messages WHERE project_id = ?').run(id);
      db.prepare('DELETE FROM versions WHERE project_id = ?').run(id);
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
        `INSERT INTO versions (id, project_id, number, kind, html, summary, plan_json, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.projectId,
        number,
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
      );
      return (await api.getVersionMeta(id))!;
    },

    async getVersion(id: string): Promise<VersionDTO | null> {
      const row = db.prepare('SELECT * FROM versions WHERE id = ?').get(id) as unknown as VersionRow | undefined;
      if (!row) return null;
      return { ...toVersionMeta(row), html: row.html ?? '' };
    },

    async getVersionMeta(id: string): Promise<VersionMetaDTO | null> {
      const row = db
        .prepare(
          `SELECT id, project_id, number, kind, summary, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at
           FROM versions WHERE id = ?`,
        )
        .get(id) as unknown as VersionRow | undefined;
      return row ? toVersionMeta(row) : null;
    },

    async listVersions(projectId: string): Promise<VersionMetaDTO[]> {
      const rows = db
        .prepare(
          `SELECT id, project_id, number, kind, summary, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at
           FROM versions WHERE project_id = ? ORDER BY number ASC`,
        )
        .all(projectId) as unknown as VersionRow[];
      return rows.map(toVersionMeta);
    },

    async hasHealChild(versionId: string): Promise<boolean> {
      const row = db
        .prepare(`SELECT 1 AS hit FROM versions WHERE parent_id = ? AND kind = 'heal' LIMIT 1`)
        .get(versionId) as unknown as { hit: number } | undefined;
      return Boolean(row);
    },

    async ping(): Promise<void> {
      db.prepare('SELECT 1 AS ok').get();
    },
  };

  return api;
}
