/**
 * 显式迁移（幂等）：node scripts/migrate.ts（package script: pnpm db:migrate）
 *  - 有 DATABASE_URL / POSTGRES_URL → Postgres（pg）
 *  - 否则 → SQLite（DATABASE_PATH，默认 ./data/app.db）
 * 生产禁止自动建表：部署前显式执行本脚本。
 */
import fs from 'node:fs';
import path from 'node:path';

function loadEnvFile(file: string): void {
  try {
    if (fs.existsSync(file) && typeof process.loadEnvFile === 'function') process.loadEnvFile(file);
  } catch {
    /* ignore */
  }
}

loadEnvFile(path.join(process.cwd(), '.env.local'));
loadEnvFile(path.join(process.cwd(), '.env'));

async function main() {
  const { getStoreKind, resolveDatabaseUrl } = await import('../src/lib/store/index.ts');
  if (getStoreKind() === 'postgres') {
    const { Pool } = await import('pg');
    const { migratePg, MIGRATION_VERSION } = await import('../src/lib/store/pg.ts');
    const url = resolveDatabaseUrl();
    const mode = (process.env.DATABASE_SSL || '').trim().toLowerCase();
    const ssl =
      mode === 'disable' || mode === 'off' || mode === 'false'
        ? false
        : mode === 'no-verify' || mode === 'require'
          ? { rejectUnauthorized: false }
          : /localhost|127\.0\.0\.1/.test(url)
            ? false
            : undefined;
    const pool = new Pool({ connectionString: url, max: 1, ssl });
    try {
      await migratePg({ query: (text, params) => pool.query(text, params ? [...params] : undefined) });
      console.log(`[migrate] postgres ok · version=${MIGRATION_VERSION}`);
    } finally {
      await pool.end();
    }
    return;
  }
  const { openSqlite, migrateSqlite, MIGRATION_VERSION } = await import('../src/lib/store/sqlite.ts');
  const file = process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'app.db');
  const db = openSqlite(file, { autoSchema: false });
  migrateSqlite(db);
  db.close();
  console.log(`[migrate] sqlite ok · ${file} · version=${MIGRATION_VERSION}`);
}

main().catch((err) => {
  console.error('[migrate] failed:', err?.message || err);
  process.exit(1);
});
