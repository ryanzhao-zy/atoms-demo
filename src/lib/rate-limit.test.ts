import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSqliteStore, openSqlite } from './store/sqlite.ts';
import { checkRateLimit } from './rate-limit.ts';

function setup() {
  return createSqliteStore(openSqlite(':memory:'));
}

async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    return await fn();
  } finally {
    for (const k of Object.keys(vars)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

test('[infra:RATE-01] DB 限流：每 IP 每小时超限 → 拒绝并给出 Retry-After；下一小时窗口恢复', async () => {
  const store = setup();
  await withEnv({ RATE_LIMIT_PER_HOUR: '2', RATE_LIMIT_GLOBAL_DAILY: '100' }, async () => {
    const t0 = Date.UTC(2026, 0, 1, 10, 0, 0);
    assert.deepEqual(await checkRateLimit(store, '1.2.3.4', t0), { ok: true });
    assert.deepEqual(await checkRateLimit(store, '1.2.3.4', t0 + 1000), { ok: true });
    const blocked = await checkRateLimit(store, '1.2.3.4', t0 + 2000);
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.match(blocked.message, /操作太频繁/);
      assert.equal(blocked.retryAfterSec, 3598);
    }
    // 其他 IP 不受该 IP 桶影响
    assert.deepEqual(await checkRateLimit(store, '5.6.7.8', t0 + 2000), { ok: true });
    // 下一小时窗口（新 bucket）恢复
    assert.deepEqual(await checkRateLimit(store, '1.2.3.4', t0 + 3600_000), { ok: true });
  });
});

test('[infra:RATE-02] DB 限流：全站每日上限独立计数，UTC 次日恢复', async () => {
  const store = setup();
  await withEnv({ RATE_LIMIT_PER_HOUR: '100', RATE_LIMIT_GLOBAL_DAILY: '1' }, async () => {
    const t0 = Date.UTC(2026, 0, 1, 23, 0, 0);
    assert.deepEqual(await checkRateLimit(store, '1.1.1.1', t0), { ok: true });
    const blocked = await checkRateLimit(store, '2.2.2.2', t0 + 1000);
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.match(blocked.message, /全站生成额度/);
      assert.ok(blocked.retryAfterSec > 0);
    }
    // UTC 跨日 → 新的一天日期桶
    assert.deepEqual(await checkRateLimit(store, '2.2.2.2', Date.UTC(2026, 0, 2, 0, 0, 1)), { ok: true });
  });
});
