import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSqliteStore, openSqlite } from './store/sqlite.ts';
import type { Store } from './store/types.ts';
import { hashRequest, lookupIdempotent, releaseIdempotent, reserveIdempotent } from './idempotency.ts';

function setup(): Store {
  return createSqliteStore(openSqlite(':memory:'));
}

const baseInput = (overrides: Partial<Parameters<typeof reserveIdempotent>[1]> = {}) => ({
  owner: 'owner-1',
  key: 'idem-key-1',
  endpoint: 'POST /api/projects',
  requestHash: hashRequest({ prompt: '做一个待办清单', mode: 'review' }),
  resourceId: 'res-1',
  responseBody: JSON.stringify({ projectId: 'res-1', replayed: true }),
  ...overrides,
});

test('[golden:IDEM-01] lookup：无记录 → proceed；hashRequest 对同参稳定、对异参不同', async () => {
  const store = setup();
  assert.deepEqual(await lookupIdempotent(store, { owner: 'owner-1', key: 'missing', requestHash: 'h1' }), {
    kind: 'proceed',
  });
  assert.equal(hashRequest({ a: 1, b: 2 }), hashRequest({ a: 1, b: 2 }));
  assert.notEqual(hashRequest({ a: 1 }), hashRequest({ a: 2 }));
});

test('[golden:IDEM-02] reserve → 同 hash 重放（Idempotent-Replayed: 1）；不同 hash 冲突', async () => {
  const store = setup();
  const input = baseInput();
  const first = await reserveIdempotent(store, input);
  assert.deepEqual(first, { kind: 'proceed' });

  const replay = await lookupIdempotent(store, {
    owner: input.owner,
    key: input.key,
    requestHash: input.requestHash,
  });
  assert.equal(replay.kind, 'replay');
  if (replay.kind !== 'replay') return;
  assert.equal(replay.response.status, 200);
  assert.equal(replay.response.headers.get('idempotent-replayed'), '1');
  assert.ok(replay.response.headers.get('content-type')?.includes('application/json'));
  assert.equal(await replay.response.text(), input.responseBody);

  const conflict = await lookupIdempotent(store, {
    owner: input.owner,
    key: input.key,
    requestHash: hashRequest({ prompt: '另一个需求', mode: 'review' }),
  });
  assert.deepEqual(conflict, { kind: 'conflict' });

  const reserveSame = await reserveIdempotent(store, input);
  assert.equal(reserveSame.kind, 'replay');
  const reserveConflict = await reserveIdempotent(store, {
    ...input,
    requestHash: hashRequest({ prompt: '另一个需求', mode: 'review' }),
  });
  assert.deepEqual(reserveConflict, { kind: 'conflict' });
});

test('[golden:IDEM-03] release：失败回滚后同 key 可重新占位', async () => {
  const store = setup();
  const input = baseInput();
  assert.deepEqual(await reserveIdempotent(store, input), { kind: 'proceed' });
  await releaseIdempotent(store, input.owner, input.key);
  assert.deepEqual(
    await lookupIdempotent(store, { owner: input.owner, key: input.key, requestHash: input.requestHash }),
    { kind: 'proceed' },
  );
  const newHash = hashRequest({ prompt: '重试后的新请求', mode: 'review' });
  assert.deepEqual(await reserveIdempotent(store, { ...input, requestHash: newHash }), { kind: 'proceed' });
  const record = await store.getIdempotency(input.owner, input.key);
  assert.equal(record?.requestHash, newHash);
  assert.equal(record?.resourceId, 'res-1');
});

test('[golden:IDEM-04] 并发同 key：只有一个请求占位成功，其余拿到重放', async () => {
  const store = setup();
  const input = baseInput();
  const results = await Promise.all([
    reserveIdempotent(store, input),
    reserveIdempotent(store, input),
    reserveIdempotent(store, input),
  ]);
  assert.equal(results.filter((r) => r.kind === 'proceed').length, 1);
  assert.equal(results.filter((r) => r.kind === 'replay').length, 2);
});
