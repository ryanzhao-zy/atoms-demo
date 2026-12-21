import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { createSqliteStore, openSqlite } from './sqlite.ts';
import { createPgStore } from './pg.ts';
import type { Store } from './types.ts';

const base = { id: 'p1', slug: 'abc123', owner: 'owner-1', title: '未命名应用', initialPrompt: '做一个待办清单' };

/** 同一份契约测试同时跑 SQLite 与 PostgreSQL（PGlite = 进程内真实 Postgres 引擎） */
async function runContract(label: string, store: Store) {
  // 1) 项目 CRUD / 过滤 / 时间戳归一化
  const p = await store.createProject(base);
  assert.equal(p.status, 'generating', label);
  assert.equal(p.versionCount, 0);
  assert.equal(p.isSeed, false);
  assert.equal(p.currentVersionId, null);
  assert.equal(typeof p.createdAt, 'number');

  await store.createProject({ ...base, id: 'p2', slug: 'def456', owner: 'owner-2' });
  await store.createProject({ ...base, id: 'p3', slug: 'ghi789', owner: 'seed', isSeed: true });

  assert.deepEqual(
    (await store.listProjectsByOwner('owner-1')).map((x) => x.id),
    ['p1'],
    `${label}: owner filter`,
  );
  assert.deepEqual(
    (await store.listSeedProjects()).map((x) => x.id),
    ['p3'],
    `${label}: seed filter`,
  );
  assert.equal((await store.getProjectBySlug('ghi789'))?.id, 'p3');
  assert.equal(await store.getProject('nope'), null);

  await store.updateProject('p1', { status: 'ready', title: '待办清单', currentVersionId: 'v1' }, 1700000000000);
  const updated = await store.getProject('p1');
  assert.equal(updated?.title, '待办清单');
  assert.equal(updated?.status, 'ready');
  assert.equal(updated?.currentVersionId, 'v1');
  assert.equal(updated?.updatedAt, 1700000000000);

  // 2) 消息与版本
  await store.addMessage({ projectId: 'p1', role: 'user', kind: 'prompt', content: '做一个待办清单', now: 1000 });
  await store.addMessage({ projectId: 'p1', role: 'assistant', kind: 'result', content: '已生成 v1', versionId: 'v1', now: 2000 });
  const msgs = await store.listMessages('p1');
  assert.deepEqual(
    msgs.map((m) => m.role),
    ['user', 'assistant'],
  );
  assert.equal(msgs[1].versionId, 'v1');

  const v1 = await store.addVersion({
    projectId: 'p1',
    kind: 'initial',
    html: '<html>1</html>',
    summary: '初始',
    plan: { title: 'T', summary: 'S', features: ['a'] },
    model: 'm',
    promptTokens: 10,
    completionTokens: 20,
    durationMs: 123,
  });
  const v2 = await store.addVersion({ projectId: 'p1', kind: 'edit', html: '<html>2</html>', summary: '修改', parentId: v1.id });
  assert.equal(v1.number, 1);
  assert.equal(v2.number, 2);
  assert.equal(v1.model, 'm');
  assert.equal(v1.promptTokens, 10);
  assert.equal(v1.completionTokens, 20);
  assert.equal(v1.durationMs, 123);
  assert.equal(typeof v1.createdAt, 'number');
  assert.equal((await store.getProject('p1'))?.versionCount, 2);

  const full = await store.getVersion(v1.id);
  assert.equal(full?.html, '<html>1</html>');
  assert.equal(full?.number, 1);
  assert.equal(await store.getVersion('missing'), null);
  assert.equal(await store.getVersionMeta('missing'), null);

  assert.equal(await store.hasHealChild(v1.id), false);
  const v3 = await store.addVersion({ projectId: 'p1', kind: 'heal', html: '<html>3</html>', summary: '修复', parentId: v1.id });
  assert.equal(v3.number, 3);
  assert.equal(await store.hasHealChild(v1.id), true);
  assert.equal(await store.hasHealChild(v2.id), false);
  assert.deepEqual(
    (await store.listVersions('p1')).map((v) => v.number),
    [1, 2, 3],
  );

  // 3) 删除级联
  await store.deleteProject('p1');
  assert.equal(await store.getProject('p1'), null);
  assert.deepEqual(await store.listMessages('p1'), []);
  assert.deepEqual(await store.listVersions('p1'), []);

  // 4) 连通性检查
  await store.ping();
}

test('SQLite 仓储契约', async () => {
  const store = createSqliteStore(openSqlite(':memory:'));
  await runContract('sqlite', store);
});

test('PostgreSQL 仓储契约（PGlite 真实 Postgres 引擎，自动建表）', async () => {
  const pg = new PGlite();
  try {
    const store = createPgStore({
      query: async (text, params) => {
        const res = await pg.query(text, params as unknown[] | undefined);
        return { rows: res.rows as Record<string, unknown>[] };
      },
    });
    await runContract('postgres', store);
  } finally {
    await pg.close();
  }
});
