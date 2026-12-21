import path from 'node:path';
import { Pool } from 'pg';
import type { Store } from './types.ts';
import { createPgStore } from './pg.ts';
import { createSqliteStore, openSqlite } from './sqlite.ts';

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
  // 未显式配置：交给连接串自身（如 ?sslmode=require）
  return undefined;
}

interface StoreGlobal {
  __nucleusStore?: Store;
  __nucleusStoreKey?: string;
}

/** 进程级单例（挂 globalThis，避免 dev HMR / 多个 route bundle 重复建连接池） */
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
      // 空闲连接被服务端断开时不要让进程崩溃
      console.error('[nucleus] postgres pool idle error:', err.message);
    });
    store = createPgStore({
      query: (text, params) => pool.query(text, params ? [...params] : undefined),
    });
  } else {
    store = createSqliteStore(openSqlite(sqlitePath));
  }

  g.__nucleusStore = store;
  g.__nucleusStoreKey = key;
  return store;
}
