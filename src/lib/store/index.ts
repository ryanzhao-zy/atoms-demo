import path from 'node:path';
import { Pool } from 'pg';
import type { Store } from './types.ts';
import { createPgStore } from './pg.ts';
import { createSqliteStore, isSqliteReady, openSqlite } from './sqlite.ts';

export type { Store } from './types.ts';

export type StoreKind = 'postgres' | 'sqlite';

/** 生产/预发通过 DATABASE_URL 接入 Postgres（兼容 Vercel Postgres 的 POSTGRES_URL）；留空回退本地 SQLite */
export function resolveDatabaseUrl(): string {
  return (process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
}

export function getStoreKind(): StoreKind {
  return resolveDatabaseUrl() ? 'postgres' : 'sqlite';
}

function buildSslConfig(url: string): false | { rejectUnauthorized: boolean } | undefined {
  const mode = (process.env.DATABASE_SSL || '').trim().toLowerCase();
  if (mode === 'disable' || mode === 'off' || mode === 'false') return false;
  if (mode === 'no-verify' || mode === 'require') return { rejectUnauthorized: false };
  try {
    const host = new URL(url).hostname;
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
  } catch {
    /* 非法 URL 交给 pg 自己报错 */
  }
  return undefined;
}

interface StoreGlobal {
  __nucleusStore?: Store;
  __nucleusStoreKey?: string;
  __nucleusReadStore?: Store;
  __nucleusReadStoreKey?: string;
}

/** 可选只读副本连接串（仅当主库为 Postgres 且与主库不同才生效） */
export function resolveReadDatabaseUrl(): string | null {
  const primary = resolveDatabaseUrl();
  const readUrl = (process.env.DATABASE_READ_URL || '').trim();
  if (!primary || !readUrl || readUrl === primary) return null;
  return readUrl;
}

/**
 * 进程级单例（挂 globalThis）。
 * 运行时不自动建表/改 schema：SQLite 校验 schema_migrations，Postgres 在首次使用时校验版本；
 * 迁移请显式执行 `pnpm db:migrate`（scripts/migrate.ts）。
 */
export function getStore(): Store {
  const g = globalThis as unknown as StoreGlobal;
  const url = resolveDatabaseUrl();
  const sqlitePath = process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'app.db');
  const key = url ? `pg:${url}` : `sqlite:${sqlitePath}`;
  if (g.__nucleusStore && g.__nucleusStoreKey === key) return g.__nucleusStore;

  let store: Store;
  if (url) {
    const pool = new Pool({
      connectionString: url,
      max: Math.max(1, Number(process.env.PG_POOL_MAX) || 3),
      ssl: buildSslConfig(url),
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
      allowExitOnIdle: true,
    });
    pool.on('error', (err) => {
      console.error('[nucleus] postgres pool idle error:', err.message);
    });
    store = createPgStore(
      { query: (text, params) => pool.query(text, params ? [...params] : undefined) },
      { autoSchema: false },
    );
  } else {
    const db = openSqlite(sqlitePath, { autoSchema: false });
    if (!isSqliteReady(db)) {
      throw new Error('数据库未迁移：请先执行 pnpm db:migrate（生产禁止自动建表）');
    }
    store = createSqliteStore(db);
  }

  g.__nucleusStore = store;
  g.__nucleusStoreKey = key;
  return store;
}

/**
 * 只读副本 Store（配置 `DATABASE_READ_URL` 后启用；未配置时直接复用主库）：
 * 只用于可容忍复制延迟的只读视图（/admin/runs 报表、Gallery 种子列表）。
 * 状态机 / 授权 / 幂等 / 任务队列 / SSE 事件等权威读写一律走 getStore() 主库，保证 read-your-writes。
 */
export function getReadStore(): Store {
  const g = globalThis as unknown as StoreGlobal;
  const readUrl = resolveReadDatabaseUrl();
  if (!readUrl) return getStore();
  const key = `pg-read:${readUrl}`;
  if (g.__nucleusReadStore && g.__nucleusReadStoreKey === key) return g.__nucleusReadStore;
  const pool = new Pool({
    connectionString: readUrl,
    max: Math.max(1, Number(process.env.PG_READ_POOL_MAX) || 2),
    ssl: buildSslConfig(readUrl),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });
  pool.on('error', (err) => {
    console.error('[nucleus] postgres read-replica pool idle error:', err.message);
  });
  const store = createPgStore(
    { query: (text, params) => pool.query(text, params ? [...params] : undefined) },
    { autoSchema: false },
  );
  g.__nucleusReadStore = store;
  g.__nucleusReadStoreKey = key;
  return store;
}
