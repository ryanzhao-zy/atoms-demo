import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSqliteStore, openSqlite } from '../store/sqlite.ts';
import type { Store } from '../store/types.ts';
import { createMockProvider } from '../llm/mock.ts';
import type { Deps } from '../agents/orchestrator.ts';
import { processNextJob } from '../jobs/worker.ts';
import { reapStale } from '../reaper.ts';
import {
  CREDIT_PACKAGES,
  creditsForTokens,
  estimateCredits,
  holdCredits,
  rechargeAccount,
  refundRunCredits,
  settleRunCredits,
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

function setup(): Store {
  return createSqliteStore(openSqlite(':memory:'));
}

test('[billing:PRICING-01] token→积分换算、hold 预估与环境变量覆盖', async () => {
  await withEnv({ CREDIT_TOKEN_UNIT: undefined, CREDIT_HOLD_BUILD: undefined }, async () => {
    assert.equal(creditsForTokens(0), 0);
    assert.equal(creditsForTokens(-5), 0);
    assert.equal(creditsForTokens(1), 1);
    assert.equal(creditsForTokens(1000), 1);
    assert.equal(creditsForTokens(1001), 2);
    assert.equal(estimateCredits('planning'), 8);
    assert.equal(estimateCredits('planning', { fast: true }), 32);
    assert.equal(estimateCredits('build'), 24);
    assert.equal(estimateCredits('edit'), 16);
    assert.equal(estimateCredits('probe'), 8);
    assert.equal(estimateCredits('heal'), 16);
    assert.equal(new Set(CREDIT_PACKAGES.map((p) => p.id)).size, CREDIT_PACKAGES.length);
    assert.ok(CREDIT_PACKAGES.every((p) => p.credits > 0 && p.priceCents > 0));
  });
  await withEnv({ CREDIT_TOKEN_UNIT: '500', CREDIT_HOLD_BUILD: '30' }, async () => {
    assert.equal(creditsForTokens(501), 2);
    assert.equal(estimateCredits('build'), 30);
  });
});

test('[billing:RECHARGE-01] 充值码校验 ADMIN_TOKEN：错误拒绝；正确按套餐入账且不落码', async () => {
  await withEnv({ ADMIN_TOKEN: 'test-recharge-code' }, async () => {
    const store = setup();
    const bad = await rechargeAccount(store, 'u1', 'starter', 'wrong-code');
    assert.deepEqual(bad, { ok: false, reason: 'invalid_code' });
    assert.equal(await store.getCreditBalance('u1'), 0);

    const badPkg = await rechargeAccount(store, 'u1', 'no-such-package', 'test-recharge-code');
    assert.deepEqual(badPkg, { ok: false, reason: 'invalid_package' });

    const good = await rechargeAccount(store, 'u1', 'starter', 'test-recharge-code');
    assert.equal(good.ok, true);
    if (!good.ok) return;
    assert.equal(good.balance, 100);
    assert.equal(good.credited, 100);
    assert.equal(good.entry.type, 'recharge');
    assert.equal(good.entry.amount, 100);
    assert.ok(!String(good.entry.metaJson).includes('test-recharge-code'), '账本不保存充值码');

    const again = await rechargeAccount(store, 'u1', 'standard', 'test-recharge-code');
    assert.equal(again.ok, true);
    if (!again.ok) return;
    assert.equal(again.balance, 600);
    const ledger = await store.listCreditLedger('u1');
    assert.equal(ledger.length, 2);
    assert.ok(ledger.every((e) => e.type === 'recharge'));
  });
});

test('[billing:LEDGER-01] 余额 0 不允许冻结（准入拒绝）；充值后可冻结；幂等不重复扣', async () => {
  await withEnv({ ADMIN_TOKEN: 'test-recharge-code', CREDIT_HOLD_PLANNING: undefined }, async () => {
    const store = setup();
    const denied = await holdCredits(store, 'u1', 'run-0', 'planning');
    assert.equal(denied.ok, false);
    assert.equal(denied.needed, 8);
    assert.equal(denied.balance, 0);
    assert.equal((await store.listCreditLedger('u1')).length, 0, '准入失败不产生流水');

    const rc = await rechargeAccount(store, 'u1', 'starter', 'test-recharge-code');
    assert.equal(rc.ok, true);
    const held = await holdCredits(store, 'u1', 'run-1', 'planning');
    assert.equal(held.ok, true);
    assert.equal(held.balance, 92);
    // 同 runId 重复冻结：幂等命中，不二次扣减
    const dup = await holdCredits(store, 'u1', 'run-1', 'planning');
    assert.equal(dup.ok, true);
    assert.equal(dup.balance, 92);
    // 余额不足：不生效
    await store.applyCreditEntry({ owner: 'u1', type: 'hold', amount: -85, refId: 'run-drain' });
    assert.equal(await store.getCreditBalance('u1'), 7);
    const denied2 = await holdCredits(store, 'u1', 'run-2', 'build');
    assert.equal(denied2.ok, false);
    assert.equal(denied2.balance, 7);
    assert.equal(await store.getCreditBalance('u1'), 7);
  });
});

test('[billing:SETTLE-01] worker 成功收口按 token 结算并退回多余 hold；取消全额退回', async () => {
  await withEnv({ ADMIN_TOKEN: 'test-recharge-code', CREDIT_TOKEN_UNIT: '1000' }, async () => {
    const store = setup();
    const deps: Deps = { store, provider: createMockProvider({ chunkDelayMs: 0, chunkSize: 4000 }) };
    await rechargeAccount(store, 'u1', 'starter', 'test-recharge-code');

    const project = await store.createProject({
      id: 'p1',
      slug: 'slug1',
      owner: 'u1',
      title: '未命名应用',
      initialPrompt: '做一个极简待办清单，支持分类',
      status: 'planning',
      activeRunId: 'run-1',
    });
    const held = await holdCredits(store, 'u1', 'run-1', 'planning');
    assert.equal(held.ok, true);
    assert.equal(held.balance, 92);
    await store.enqueueJob({
      projectId: 'p1',
      runId: 'run-1',
      kind: 'planning',
      payload: { prompt: project.initialPrompt, mode: 'review' },
    });
    const finished = await processNextJob(deps, { workerId: 'w-biz' });
    assert.equal(finished?.status, 'succeeded');
    assert.equal((await store.getProject('p1'))?.status, 'awaiting_approval');

    const runs = await store.listRuns({ projectId: 'p1', runId: 'run-1', limit: 500 });
    const tokens = runs.reduce((n, r) => n + r.promptTokens + r.completionTokens, 0);
    const expectedActual = Math.min(8, creditsForTokens(tokens));
    assert.ok(tokens > 0 && expectedActual >= 1);
    assert.equal(await store.getCreditBalance('u1'), 100 - expectedActual, '结算按实际 token 扣除并退回多余 hold');
    const settle = await store.getCreditEntry('u1', 'settle', 'run-1');
    assert.ok(settle);
    assert.equal(settle.amount, 8 - expectedActual);
    const meta = JSON.parse(settle.metaJson ?? '{}') as { actual?: number; tokens?: number };
    assert.equal(meta.actual, expectedActual);
    assert.equal(meta.tokens, tokens);

    // 取消 → 全额退回 hold
    const p2 = await store.createProject({
      id: 'p2',
      slug: 'slug2',
      owner: 'u1',
      title: '取消测试',
      initialPrompt: '做一个记账本',
      status: 'planning',
      activeRunId: 'run-2',
    });
    const balanceBefore = await store.getCreditBalance('u1');
    await holdCredits(store, 'u1', 'run-2', 'planning');
    assert.equal(await store.getCreditBalance('u1'), balanceBefore - 8);
    await store.enqueueJob({
      projectId: 'p2',
      runId: 'run-2',
      kind: 'planning',
      payload: { prompt: p2.initialPrompt, mode: 'review' },
    });
    await store.requestCancelJob('p2', 'run-2');
    const cancelled = await processNextJob(deps, { workerId: 'w-biz' });
    assert.equal(cancelled?.status, 'cancelled');
    assert.equal(await store.getCreditBalance('u1'), balanceBefore, '取消后 hold 全额退回');
    const refund = await store.getCreditEntry('u1', 'refund', 'run-2');
    assert.equal(refund?.amount, 8);
  });
});

test('[billing:REAPER-01] 非终态超时回收：reaper 退还该 run 的积分冻结', async () => {
  await withEnv({ ADMIN_TOKEN: 'test-recharge-code', CREDIT_HOLD_PLANNING: undefined }, async () => {
    const store = setup();
    await rechargeAccount(store, 'u1', 'starter', 'test-recharge-code');
    await store.createProject({
      id: 'p-stale',
      slug: 'stale1',
      owner: 'u1',
      title: '超时项目',
      initialPrompt: '做一个待办',
      status: 'building',
      activeRunId: 'run-stale',
      now: 1000,
    });
    const held = await holdCredits(store, 'u1', 'run-stale', 'build');
    assert.equal(held.ok, true);
    const afterHold = await store.getCreditBalance('u1');
    assert.equal(afterHold, 100 - 24);
    const result = await reapStale(store, 1000 + 10 * 60 * 1000 + 1);
    assert.ok(result.interrupted >= 1);
    assert.equal(await store.getCreditBalance('u1'), 100, 'reaper 回收后 hold 全额退回');
  });
});

test('[billing:IDEMPOTENT-01] settle / refund 按 runId 幂等，不重复退', async () => {
  const store = setup();
  await store.applyCreditEntry({ owner: 'u', type: 'recharge', amount: 50, refId: 'order-x' });
  await store.applyCreditEntry({ owner: 'u', type: 'hold', amount: -10, refId: 'run-i' });
  const first = await settleRunCredits(store, 'u', 'p-none', 'run-i');
  assert.deepEqual(first, { tokens: 0, actual: 0, refunded: 10 });
  assert.equal(await store.getCreditBalance('u'), 50);
  const second = await settleRunCredits(store, 'u', 'p-none', 'run-i');
  assert.equal(second, null, '已结算不重复');
  const refund = await refundRunCredits(store, 'u', 'run-i', 'late');
  assert.equal(refund, null, '已结算不再退款');
  assert.equal(await store.getCreditBalance('u'), 50);
});
