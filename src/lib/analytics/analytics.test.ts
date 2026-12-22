import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSqliteStore, openSqlite } from '../store/sqlite.ts';
import {
  TOKEN_ACTIONS,
  TOKEN_ACTION_LABELS,
  analyticsDayKey,
  analyticsRangeDays,
  analyticsRetentionMs,
  analyticsSinceDay,
  buildActionReport,
  getAnalyticsReport,
  recordTokenAction,
} from './index.ts';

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

test('[analytics:DAY-01] 分析时区自然日（默认 UTC+8）、区间起始日与动作清单', () => {
  const ts = Date.UTC(2026, 0, 1, 17, 0, 0); // 北京时间 2026-01-02 01:00
  assert.equal(analyticsDayKey(ts, 480), '2026-01-02');
  assert.equal(analyticsDayKey(ts, 0), '2026-01-01');
  const now = Date.UTC(2026, 0, 3, 4, 0, 0); // 北京时间 2026-01-03 12:00
  assert.equal(analyticsSinceDay(7, now, 480), '2025-12-28');
  assert.equal(analyticsSinceDay(1, now, 480), '2026-01-03');
  assert.equal(analyticsRangeDays(0), 1);
  assert.equal(analyticsRangeDays(999), 90);

  assert.deepEqual([...TOKEN_ACTIONS], ['planning', 'build', 'replan', 'edit', 'heal']);
  assert.ok(TOKEN_ACTIONS.every((a) => TOKEN_ACTION_LABELS[a].length > 0));
});

test('[analytics:REPORT-01] 报告聚合：固定 5 类动作顺序 / 无数据补 0 / 合计透传', () => {
  const now = Date.UTC(2026, 0, 3, 4, 0, 0); // UTC+8 2026-01-03
  const report = buildActionReport({
    days: 3,
    now,
    tzOffsetMinutes: 480,
    rows: [
      {
        action: 'page_view', // 旧/非白名单事件即使出现在存储层也不进报告
        todayPv: 99,
        todayUv: 99,
        rangePv: 99,
        rangeUv: 99,
        totalPv: 99,
        totalUv: 99,
      },
      {
        action: 'planning',
        todayPv: 2,
        todayUv: 1,
        rangePv: 5,
        rangeUv: 2,
        totalPv: 9,
        totalUv: 3,
      },
      {
        action: 'heal',
        todayPv: 1,
        todayUv: 1,
        rangePv: 1,
        rangeUv: 1,
        totalPv: 2,
        totalUv: 2,
      },
    ],
    overall: { todayPv: 3, todayUv: 2, rangePv: 6, rangeUv: 2, totalPv: 11, totalUv: 3 },
  });
  assert.equal(report.days, 3);
  assert.equal(report.today, '2026-01-03');
  assert.equal(report.sinceDay, '2026-01-01');
  assert.equal(report.tzOffsetMinutes, 480);
  assert.deepEqual(
    report.actions.map((a) => a.action),
    ['planning', 'build', 'replan', 'edit', 'heal'],
  );
  assert.deepEqual(report.actions[0], {
    action: 'planning',
    today: { pv: 2, uv: 1 },
    range: { pv: 5, uv: 2 },
    total: { pv: 9, uv: 3 },
  });
  for (const action of ['build', 'replan', 'edit'] as const) {
    const row = report.actions.find((a) => a.action === action)!;
    assert.deepEqual(row.today, { pv: 0, uv: 0 });
    assert.deepEqual(row.range, { pv: 0, uv: 0 });
    assert.deepEqual(row.total, { pv: 0, uv: 0 });
  }
  assert.deepEqual(report.actions[4], {
    action: 'heal',
    today: { pv: 1, uv: 1 },
    range: { pv: 1, uv: 1 },
    total: { pv: 2, uv: 2 },
  });
  assert.deepEqual(report.total, {
    today: { pv: 3, uv: 2 },
    range: { pv: 6, uv: 2 },
    total: { pv: 11, uv: 3 },
  });
});

test('[analytics:INGEST-01] 服务端记录消费 token 动作 → 按动作 PV/UV 报告端到端（SQLite，种子跳过）', async () => {
  await withEnv({ ANALYTICS_TZ_OFFSET_MINUTES: '480', ANALYTICS_RETENTION_DAYS: '30' }, async () => {
    const store = createSqliteStore(openSqlite(':memory:'));
    const now = Date.UTC(2026, 0, 3, 4, 0, 0); // UTC+8 2026-01-03 12:00
    const day = 86_400_000;
    await recordTokenAction(store, { action: 'planning', owner: 'u1', now });
    await recordTokenAction(store, { action: 'planning', owner: 'u2', now: now - day });
    await recordTokenAction(store, { action: 'build', owner: 'u2', now });
    await recordTokenAction(store, { action: 'edit', owner: 'u1', now: now - 2 * day });
    await recordTokenAction(store, { action: 'heal', owner: 'seed', now }); // 种子项目不计入
    await store.insertAnalyticsEvent({ name: 'publish', owner: 'u3', day: '2026-01-03', now });

    const report = await getAnalyticsReport(store, { days: 7, now });
    assert.equal(report.days, 7);
    assert.equal(report.today, '2026-01-03');
    assert.equal(report.sinceDay, '2025-12-28');
    assert.equal(report.tzOffsetMinutes, 480);
    const byAction = Object.fromEntries(report.actions.map((a) => [a.action, a]));
    assert.deepEqual(byAction.planning, {
      action: 'planning',
      today: { pv: 1, uv: 1 },
      range: { pv: 2, uv: 2 },
      total: { pv: 2, uv: 2 },
    });
    assert.deepEqual(byAction.build.today, { pv: 1, uv: 1 });
    assert.deepEqual(byAction.build.range, { pv: 1, uv: 1 });
    assert.deepEqual(byAction.edit.today, { pv: 0, uv: 0 });
    assert.deepEqual(byAction.edit.range, { pv: 1, uv: 1 });
    assert.deepEqual(byAction.edit.total, { pv: 1, uv: 1 });
    assert.deepEqual(byAction.heal.range, { pv: 0, uv: 0 }, '种子项目 heal 不计入');
    assert.deepEqual(byAction.replan.total, { pv: 0, uv: 0 });
    assert.deepEqual(report.total, {
      today: { pv: 2, uv: 2 },
      range: { pv: 4, uv: 2 },
      total: { pv: 4, uv: 2 },
    });
    assert.equal(analyticsRetentionMs(), 30 * day);
    await withEnv({ ANALYTICS_RETENTION_DAYS: undefined }, async () => {
      assert.equal(analyticsRetentionMs(), 180 * day);
    });
  });
});
