#!/usr/bin/env node
/**
 * 本地验证 Postgres 驱动链路用的「假 Postgres 服务器」：
 * 用 PGlite（WASM 版真实 Postgres 引擎）+ pglite-socket 暴露 TCP 端口，让 `pg` 客户端可以连上。
 * 仅用于开发/测试，不要用于生产。
 *
 *   node scripts/pg-test-server.mjs            # 默认 127.0.0.1:5433
 *   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5433/postgres pnpm dev
 */
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const port = Number(process.env.PG_TEST_PORT || 5433);
const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1' });
await server.start();
console.log(`[pg-test] PGlite socket server ready on 127.0.0.1:${port}`);

const shutdown = async () => {
  try {
    await server.stop();
    await db.close();
  } finally {
    process.exit(0);
  }
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
