import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { createSqliteStore, openSqlite } from './sqlite.ts';
import { createPgStore } from './pg.ts';
import type { Store } from './types.ts';

const base = { id: 'p1', slug: 'abc123', owner: 'owner-1', title: '未命名应用', initialPrompt: '做一个待办清单' };

async function runContract(label: string, store: Store) {
  const now = 1_700_000_000_000;

  // 1) 项目 CRUD + 新字段
  const p = await store.createProject({ ...base, status: 'planning', activeRunId: 'run-1', now });
  assert.equal(p.status, 'planning', label);
  assert.equal(p.activeRunId, 'run-1');
  assert.equal(p.publishMode, 'latest');
  assert.equal(p.publishedVersionId, null);
  assert.equal(p.versionCount, 0);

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

  // 2) CAS（status + active_run_id fencing）
  assert.equal(
    await store.casUpdateProject('p1', { status: 'planning', activeRunId: 'wrong' }, { status: 'awaiting_approval' }),
    false,
  );
  assert.equal(
    await store.casUpdateProject(
      'p1',
      { status: 'planning', activeRunId: 'run-1' },
      { status: 'awaiting_approval', activeRunId: null },
      now + 1000,
    ),
    true,
  );
  let fresh = (await store.getProject('p1'))!;
  assert.equal(fresh.status, 'awaiting_approval');
  assert.equal(fresh.activeRunId, null);
  assert.equal(fresh.updatedAt, now + 1000);
  // 旧 token 写入落空
  assert.equal(await store.casUpdateProject('p1', { activeRunId: 'run-1' }, { status: 'error' }), false);
  assert.equal(
    await store.casUpdateProject(
      'p1',
      { status: 'awaiting_approval', activeRunId: null },
      { status: 'building', activeRunId: 'run-2', title: '待办清单' },
    ),
    true,
  );
  await store.updateProject('p1', { publishMode: 'pinned', publishedVersionId: 'v-x' });
  fresh = (await store.getProject('p1'))!;
  assert.equal(fresh.title, '待办清单');
  assert.equal(fresh.publishMode, 'pinned');
  assert.equal(fresh.publishedVersionId, 'v-x');

  // 3) 消息与版本
  await store.addMessage({ projectId: 'p1', role: 'user', kind: 'prompt', content: '做一个待办清单', now: 1000 });
  await store.addMessage({
    projectId: 'p1',
    role: 'assistant',
    kind: 'result',
    content: '已生成 v1',
    versionId: 'v1',
    now: 2000,
  });
  assert.deepEqual(
    (await store.listMessages('p1')).map((m) => m.role),
    ['user', 'assistant'],
  );
  const v1 = await store.addVersion({
    projectId: 'p1',
    kind: 'initial',
    html: '<html>1</html>',
    files: { 'index.html': '<html>1</html>', 'src/main.tsx': 'console.log(1)' },
    summary: '初始',
    plan: { title: 'T', summary: 'S', features: ['a'] },
    model: 'm',
    promptTokens: 10,
    completionTokens: 20,
    durationMs: 123,
  });
  const v2 = await store.addVersion({
    projectId: 'p1',
    kind: 'edit',
    html: '<html>2</html>',
    summary: '修改',
    parentId: v1.id,
  });
  assert.equal(v1.number, 1);
  assert.equal(v2.number, 2);
  assert.equal(v1.completionTokens, 20);
  assert.equal(v1.model, 'm');
  assert.equal(typeof v1.createdAt, 'number');
  assert.deepEqual((await store.getVersion(v1.id))?.files, {
    'index.html': '<html>1</html>',
    'src/main.tsx': 'console.log(1)',
  });
  assert.equal((await store.getProject('p1'))?.versionCount, 2);
  assert.equal((await store.getVersion(v1.id))?.html, '<html>1</html>');
  assert.equal(await store.getVersion('missing'), null);
  assert.equal(await store.hasHealChild(v1.id), false);
  const v3 = await store.addVersion({
    projectId: 'p1',
    kind: 'heal',
    html: '<html>3</html>',
    files: null,
    summary: '修复',
    parentId: v1.id,
  });
  assert.equal(v3.number, 3);
  assert.equal((await store.getVersion(v3.id))?.files, null);
  // 服务端沙箱验收结论：写入 → 读取 → 清空（verify_json，SQLite 与 Postgres 行为一致）
  assert.equal((await store.getVersion(v1.id))?.verification, null);
  assert.equal(
    await store.setVersionVerification(v1.id, {
      verifiedBy: 'server',
      engine: 'playwright',
      ok: true,
      authoritative: true,
      issues: [],
      durationMs: 1234,
      evidence: { blockedRequests: 0, shots: [{ width: 390, height: 844, hash: 'abc123', bytes: 2048 }] },
      ranAt: 1_700_000_000_000,
    }),
    true,
  );
  const verified = (await store.getVersion(v1.id))?.verification;
  assert.ok(verified, '验收结论应可回读');
  assert.equal(verified.verifiedBy, 'server');
  assert.equal(verified.authoritative, true);
  assert.equal(verified.evidence.blockedRequests, 0);
  assert.equal((verified.evidence.shots as unknown[]).length, 1);
  // 列表接口也应带上轻量验收信息（详情页徽标依赖它）
  const listed = await store.listVersions('p1');
  assert.equal(listed.find((v) => v.id === v1.id)?.verification?.verifiedBy, 'server');
  assert.equal(await store.setVersionVerification('missing-version', { verifiedBy: 'none' } as never), false);
  assert.equal(await store.setVersionVerification(v1.id, null), true);
  assert.equal((await store.getVersion(v1.id))?.verification, null);
  assert.equal(await store.hasHealChild(v1.id), true);
  assert.equal(await store.hasHealChild(v2.id), false);
  assert.deepEqual(
    (await store.listVersions('p1')).map((v) => v.number),
    [1, 2, 3],
  );

  // 4) plans：版本化 + supersede
  const nowT = Date.now();
  const pl1 = await store.createPlan({
    projectId: 'p1',
    plan: { title: 'P1', summary: 's', features: ['f'] },
    expiresAt: nowT + 1000,
  });
  assert.equal(pl1.version, 1);
  assert.equal(pl1.status, 'draft');
  await store.updatePlan(pl1.id, {
    status: 'edited',
    plan: { title: 'P1x', summary: 's', features: ['f'], interactions: ['i'] },
    editedByUser: true,
    approvedAt: nowT,
  });
  const pl1b = (await store.getPlan(pl1.id))!;
  assert.equal(pl1b.status, 'edited');
  assert.equal(pl1b.plan.title, 'P1x');
  assert.equal(pl1b.editedByUser, true);
  assert.equal(pl1b.approvedAt, nowT);
  const pl2 = await store.createPlan({
    projectId: 'p1',
    plan: { title: 'P2', summary: 's2', features: [] },
    expiresAt: nowT + 2000,
  });
  assert.equal(pl2.version, 2);
  assert.equal((await store.getLatestPlan('p1'))?.id, pl2.id);
  await store.supersedePlans('p1');
  assert.equal((await store.getPlan(pl1.id))?.status, 'superseded');
  assert.equal((await store.getPlan(pl2.id))?.status, 'superseded');
  assert.equal((await store.listPlans('p1')).length, 2);

  // 5) runs
  await store.addRun({
    projectId: 'p1',
    runId: 'run-2',
    kind: 'build',
    agent: 'alex',
    status: 'succeeded',
    model: 'm',
    promptVersion: 'v1.0.0',
    promptTokens: 100,
    completionTokens: 200,
    costEst: 0.01,
    durationMs: 5000,
    ttftMs: 800,
    now: nowT,
  });
  await store.addRun({
    projectId: 'p1',
    runId: 'run-2',
    kind: 'validate',
    tool: 'html.validate',
    status: 'failed',
    errorCode: 'NO_SCRIPT',
    durationMs: 3,
    now: nowT + 1,
  });
  const runs = await store.listRuns({ projectId: 'p1' });
  assert.equal(runs.length, 2);
  assert.equal(runs[0].kind, 'validate');
  const buildRun = runs.find((r) => r.kind === 'build')!;
  assert.equal(buildRun.promptVersion, 'v1.0.0');
  assert.equal(buildRun.agent, 'alex');
  assert.equal(buildRun.ttftMs, 800);
  assert.equal(buildRun.costEst, 0.01);
  assert.equal((await store.listRuns({ runId: 'run-2' })).length, 2);
  assert.equal(await store.getLatestRunId('p1'), 'run-2');
  assert.equal(await store.getLatestRunId('p2'), null);
  await store.addRun({
    projectId: 'p1',
    runId: 'run-3',
    kind: 'edit',
    agent: 'editor',
    status: 'succeeded',
    now: nowT + 2,
  });
  assert.equal(await store.getLatestRunId('p1'), 'run-3');
  assert.equal(await store.getLatestRunId('missing'), null);

  // 6) quotas：consume → 超限 → refund → 可再用
  const q1 = await store.consumeQuota('owner-1', 2, nowT);
  assert.equal(q1.ok, true);
  assert.equal(q1.used, 1);
  assert.equal(q1.limit, 2);
  assert.equal((await store.consumeQuota('owner-1', 2, nowT)).ok, true);
  const q3 = await store.consumeQuota('owner-1', 2, nowT);
  assert.equal(q3.ok, false);
  assert.equal(q3.used, 2);
  await store.refundQuota('owner-1', nowT);
  const q4 = await store.consumeQuota('owner-1', 2, nowT);
  assert.equal(q4.ok, true);
  assert.equal(q4.used, 2);

  // 7) idempotency：唯一约束 + 原子插入 + 删除（失败回滚后同 key 可重新占位）
  const rec = {
    owner: 'owner-1',
    key: 'k-1',
    endpoint: 'POST /api/projects',
    requestHash: 'h1',
    resourceId: 'res-1',
    responseStatus: 200,
    responseBody: '{"projectId":"res-1"}',
    createdAt: nowT,
  };
  assert.equal(await store.insertIdempotency(rec), true);
  assert.equal(await store.insertIdempotency({ ...rec, requestHash: 'h2' }), false);
  const got = await store.getIdempotency('owner-1', 'k-1');
  assert.equal(got?.requestHash, 'h1');
  assert.equal(got?.resourceId, 'res-1');
  assert.equal(await store.getIdempotency('owner-1', 'missing'), null);
  await store.deleteIdempotency('owner-1', 'k-1');
  assert.equal(await store.getIdempotency('owner-1', 'k-1'), null);
  await store.deleteIdempotency('owner-1', 'k-1'); // 幂等：删除不存在的记录不报错
  assert.equal(await store.insertIdempotency({ ...rec, requestHash: 'h3' }), true);
  assert.equal((await store.getIdempotency('owner-1', 'k-1'))?.requestHash, 'h3');

  // 8) reaper 数据面：非终态超时回收 / 待审批过期
  await store.createProject({
    ...base,
    id: 'pr',
    slug: 'reap1',
    owner: 'owner-3',
    status: 'building',
    activeRunId: 'run-old',
    now: 1000,
  });
  const reaped = await store.reapStaleProjects(5000, 9000);
  assert.ok(reaped.some((r) => r.id === 'pr' && r.owner === 'owner-3'));
  const pr = (await store.getProject('pr'))!;
  assert.equal(pr.status, 'error');
  assert.equal(pr.activeRunId, null);
  assert.equal(pr.updatedAt, 9000);

  await store.createProject({
    ...base,
    id: 'pe',
    slug: 'exp1',
    owner: 'owner-4',
    status: 'planning',
    activeRunId: 'run-x',
    now: 1000,
  });
  await store.casUpdateProject(
    'pe',
    { status: 'planning', activeRunId: 'run-x' },
    { status: 'awaiting_approval', activeRunId: null },
  );
  await store.createPlan({
    projectId: 'pe',
    plan: { title: '旧计划', summary: '', features: [] },
    expiresAt: 5000,
    now: 1000,
  });
  const expired = await store.expirePendingPlans(9000);
  assert.ok(expired.some((r) => r.id === 'pe'));
  assert.equal((await store.getProject('pe'))?.status, 'error');
  assert.equal((await store.getLatestPlan('pe'))?.status, 'expired');

  // 9) 删除级联
  await store.deleteProject('p1');
  assert.equal(await store.getProject('p1'), null);
  assert.deepEqual(await store.listMessages('p1'), []);
  assert.deepEqual(await store.listVersions('p1'), []);
  assert.deepEqual(await store.listPlans('p1'), []);
  assert.deepEqual(await store.listRuns({ projectId: 'p1' }), []);
  assert.deepEqual(await store.listJobs({ projectId: 'p1' }), []);
  assert.deepEqual(await store.listRunEvents({ projectId: 'p1' }), []);

  // 10) 任务队列：入队 / 原子领取 / 心跳 / 取消 / 完成 / 租约过期回收
  const job1 = await store.enqueueJob({
    projectId: 'pe',
    runId: 'run-q1',
    kind: 'planning',
    payload: { prompt: '做一个待办', mode: 'fast' },
    now: 1000,
  });
  assert.equal(job1.status, 'queued');
  assert.equal(job1.attempts, 0);
  assert.equal(job1.maxAttempts, 2);
  assert.deepEqual(job1.payload, { prompt: '做一个待办', mode: 'fast' });
  assert.equal((await store.getJob(job1.id))?.kind, 'planning');
  assert.equal((await store.listJobs({ projectId: 'pe', status: 'queued' })).length, 1);

  const claimed1 = await store.claimJob({ workerId: 'w1', leaseMs: 100, now: 1000 });
  assert.ok(claimed1 && claimed1.id === job1.id);
  assert.equal(claimed1.status, 'running');
  assert.equal(claimed1.attempts, 1);
  assert.equal(claimed1.workerId, 'w1');
  assert.equal(claimed1.leaseExpiresAt, 1100);
  assert.equal(await store.claimJob({ workerId: 'w2', leaseMs: 100, now: 1000 }), null, '已被领取的任务不可重复领取');

  const hb = await store.heartbeatJob(job1.id, 'w1', 500, 1050);
  assert.deepEqual(hb, { ok: true, cancelRequested: false });
  assert.equal((await store.getJob(job1.id))?.leaseExpiresAt, 1550);
  assert.equal(await store.requestCancelJob('pe', 'run-q1', 1060), 1);
  assert.deepEqual(await store.heartbeatJob(job1.id, 'w1', 500, 1060), { ok: true, cancelRequested: true });
  assert.equal(await store.completeJob(job1.id, 'w-other', 'succeeded', null, 1070), false);
  assert.equal(await store.completeJob(job1.id, 'w1', 'cancelled', 'cancelled', 1070), true);
  assert.equal((await store.getJob(job1.id))?.status, 'cancelled');
  assert.equal((await store.getJob(job1.id))?.leaseExpiresAt, null);

  // queued 任务被请求取消后仍可被领取（worker 看到 cancelRequested 后走取消收口）
  const job2 = await store.enqueueJob({ projectId: 'pe', runId: 'run-q2', kind: 'build', now: 2000 });
  assert.equal(await store.requestCancelJob('pe', 'run-q2', 2010), 1);
  const claimed2 = await store.claimJob({ workerId: 'w1', leaseMs: 100, now: 2020 });
  assert.ok(claimed2 && claimed2.id === job2.id);
  assert.equal(claimed2.cancelRequested, true);
  await store.completeJob(job2.id, 'w1', 'cancelled', null, 2030);

  // 租约过期：第一次领取后 worker 崩溃 → 其他 worker 重新领取（attempts+1）；超过 maxAttempts 标记 failed
  const job3 = await store.enqueueJob({ projectId: 'pe', runId: 'run-q3', kind: 'edit', now: 3000 });
  const c3a = await store.claimJob({ workerId: 'w-a', leaseMs: 100, now: 3000 });
  assert.ok(c3a && c3a.id === job3.id);
  assert.equal(c3a.attempts, 1);
  const c3b = await store.claimJob({ workerId: 'w-b', leaseMs: 100, now: 3200 });
  assert.ok(c3b && c3b.id === job3.id);
  assert.equal(c3b.attempts, 2);
  assert.equal(c3b.workerId, 'w-b');
  assert.equal(await store.claimJob({ workerId: 'w-c', leaseMs: 100, now: 3400 }), null);
  const expiredJob = (await store.getJob(job3.id))!;
  assert.equal(expiredJob.status, 'failed');
  assert.equal(expiredJob.lastError, 'lease expired');

  // 11) 事件日志：全局递增 id / 游标续传 / run 过滤 / 清理
  const ev1 = await store.appendRunEvent({
    projectId: 'pe',
    runId: 'run-e1',
    type: 'stage',
    payload: '{"v":1,"type":"stage"}',
    now: 1000,
  });
  const ev2 = await store.appendRunEvent({
    projectId: 'pe',
    runId: 'run-e1',
    type: 'done',
    payload: '{"v":1,"type":"done"}',
    now: 2000,
  });
  const ev3 = await store.appendRunEvent({
    projectId: 'pe',
    runId: 'run-e2',
    type: 'stage',
    payload: '{"v":1,"type":"stage"}',
    now: 3000,
  });
  assert.ok(ev1.id > 0 && ev2.id > ev1.id && ev3.id > ev2.id);
  assert.equal(ev1.projectId, 'pe');
  const allEv = await store.listRunEvents({ projectId: 'pe' });
  assert.equal(allEv.length, 3);
  assert.deepEqual(
    allEv.map((e) => e.id),
    [ev1.id, ev2.id, ev3.id],
  );
  assert.equal((await store.listRunEvents({ projectId: 'pe', afterId: ev1.id })).length, 2);
  assert.equal((await store.listRunEvents({ projectId: 'pe', runId: 'run-e1' })).length, 2);
  assert.equal((await store.listRunEvents({ projectId: 'pe', runId: 'run-e1', afterId: ev1.id }))[0]?.id, ev2.id);
  assert.equal(await store.getLatestRunEventId('pe'), ev3.id);
  assert.equal(await store.getFirstRunEventId('pe', 'run-e1'), ev1.id);
  assert.equal(await store.getFirstRunEventId('pe', 'missing'), null);
  assert.equal(await store.getLatestRunEventId('no-such-project'), 0);
  assert.equal(await store.pruneRunEvents(2500), 2);
  assert.equal((await store.listRunEvents({ projectId: 'pe' })).length, 1);

  // 12) 限流桶：原子累加 / 固定窗口重置时间 / 清理
  const rl1 = await store.hitRateLimit('rate:test:ip:1', 5000, 1000);
  assert.deepEqual(rl1, { count: 1, resetAt: 5000 });
  const rl2 = await store.hitRateLimit('rate:test:ip:1', 5000, 1100);
  assert.deepEqual(rl2, { count: 2, resetAt: 5000 });
  const rl3 = await store.hitRateLimit('rate:test:ip:2', 6000, 1100);
  assert.deepEqual(rl3, { count: 1, resetAt: 6000 });
  assert.ok((await store.pruneRateLimits(5500)) >= 1);
  assert.deepEqual(await store.hitRateLimit('rate:test:ip:1', 7000, 2000), { count: 1, resetAt: 7000 });

  // 13) 商业化：积分钱包 / 账本（原子余额、幂等、余额不足不生效）
  assert.equal(await store.getCreditBalance('owner-credit'), 0);
  const c1 = await store.applyCreditEntry({
    owner: 'owner-credit',
    type: 'recharge',
    amount: 100,
    refId: 'order-1',
    metaJson: '{"packageId":"starter"}',
    now: 1000,
  });
  assert.equal(c1.ok, true);
  assert.equal(c1.applied, true);
  assert.equal(c1.duplicate, false);
  assert.equal(c1.balance, 100);
  assert.equal(c1.entry?.balanceAfter, 100);
  assert.equal(c1.entry?.type, 'recharge');
  const c1dup = await store.applyCreditEntry({
    owner: 'owner-credit',
    type: 'recharge',
    amount: 100,
    refId: 'order-1',
    now: 1100,
  });
  assert.equal(c1dup.ok, true);
  assert.equal(c1dup.applied, false);
  assert.equal(c1dup.duplicate, true);
  assert.equal(c1dup.balance, 100, '同 (owner,type,refId) 不重复入账');

  const h1 = await store.applyCreditEntry({
    owner: 'owner-credit',
    type: 'hold',
    amount: -8,
    refId: 'run-a',
    metaJson: '{"kind":"planning"}',
    now: 1200,
  });
  assert.equal(h1.ok, true);
  assert.equal(h1.balance, 92);
  const h2 = await store.applyCreditEntry({
    owner: 'owner-credit',
    type: 'hold',
    amount: -1000,
    refId: 'run-b',
    now: 1300,
  });
  assert.equal(h2.ok, false, '余额不足不生效');
  assert.equal(h2.applied, false);
  assert.equal(h2.entry, null);
  assert.equal(h2.balance, 92);
  assert.equal(await store.getCreditBalance('owner-credit'), 92);

  const s1 = await store.applyCreditEntry({
    owner: 'owner-credit',
    type: 'settle',
    amount: 5,
    refId: 'run-a',
    metaJson: '{"actual":3,"refunded":5}',
    now: 1400,
  });
  assert.equal(s1.ok, true);
  assert.equal(s1.balance, 97);
  const h4 = await store.applyCreditEntry({
    owner: 'owner-credit',
    type: 'hold',
    amount: -10,
    refId: 'run-d',
    now: 1500,
  });
  assert.equal(h4.balance, 87);
  const r1 = await store.applyCreditEntry({
    owner: 'owner-credit',
    type: 'refund',
    amount: 10,
    refId: 'run-d',
    now: 1600,
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.balance, 97, '失败/取消全额退回 hold');

  assert.equal((await store.getCreditEntry('owner-credit', 'recharge', 'order-1'))?.amount, 100);
  assert.equal(await store.getCreditEntry('owner-credit', 'hold', 'missing'), null);
  const ledger = await store.listCreditLedger('owner-credit');
  assert.equal(ledger.length, 5, '余额不足的 hold 不写流水');
  assert.equal(ledger[0]?.refId, 'run-d');
  assert.equal(ledger[0]?.type, 'refund');
  assert.equal(ledger[ledger.length - 1]?.refId, 'order-1');
  assert.equal(await store.listCreditLedger('owner-credit', 2).then((rows) => rows.length), 2);

  // 14) 产品埋点：消费 token 动作的 PV / UV（今日 / 区间 / 累计 + 跨动作去重合计）+ 清理
  const evA = await store.insertAnalyticsEvent({
    name: 'planning',
    owner: 'u1',
    day: '2026-01-03',
    now: 1000,
  });
  assert.equal(evA.name, 'planning');
  assert.equal(evA.owner, 'u1');
  assert.equal(evA.day, '2026-01-03');
  assert.equal(evA.createdAt, 1000);
  await store.insertAnalyticsEvent({ name: 'planning', owner: 'u1', day: '2026-01-03', now: 1100 });
  await store.insertAnalyticsEvent({ name: 'planning', owner: 'u2', day: '2026-01-02', now: 1200 });
  await store.insertAnalyticsEvent({ name: 'planning', owner: 'u2', day: '2025-12-31', now: 1300 });
  await store.insertAnalyticsEvent({ name: 'build', owner: 'u1', day: '2026-01-03', now: 1400 });
  await store.insertAnalyticsEvent({ name: 'edit', owner: 'u1', day: '2026-01-02', now: 1500 });
  await store.insertAnalyticsEvent({ name: 'heal', owner: 'u3', day: '2026-01-03', now: 1600 });
  await store.insertAnalyticsEvent({ name: 'page_view', owner: 'u1', day: '2026-01-03', now: 1700 });
  await store.insertAnalyticsEvent({ name: 'publish', owner: 'u4', day: '2026-01-03', now: 1800 });

  const tokenActions = ['planning', 'build', 'replan', 'edit', 'heal'] as const;
  const stats = await store.getActionAnalytics({
    today: '2026-01-03',
    sinceDay: '2026-01-01',
    actions: tokenActions,
  });
  assert.deepEqual(
    stats.rows.map((r) => r.action),
    ['build', 'edit', 'heal', 'planning'],
  );
  const byAction = Object.fromEntries(stats.rows.map((r) => [r.action, r]));
  assert.deepEqual(byAction.build, {
    action: 'build',
    todayPv: 1,
    todayUv: 1,
    rangePv: 1,
    rangeUv: 1,
    totalPv: 1,
    totalUv: 1,
  });
  assert.deepEqual(byAction.edit, {
    action: 'edit',
    todayPv: 0,
    todayUv: 0,
    rangePv: 1,
    rangeUv: 1,
    totalPv: 1,
    totalUv: 1,
  });
  assert.deepEqual(byAction.planning, {
    action: 'planning',
    todayPv: 2,
    todayUv: 1,
    rangePv: 3,
    rangeUv: 2,
    totalPv: 4,
    totalUv: 2,
  });
  assert.equal(byAction.heal.todayPv, 1);
  assert.equal(byAction.replan, undefined, '无数据的动作不返回行');
  // overall：仅统计 actions 内事件；UV 跨动作按 owner 去重（u1/u2/u3）；page_view / publish 不计入
  assert.deepEqual(stats.overall, {
    todayPv: 4,
    todayUv: 2,
    rangePv: 6,
    rangeUv: 3,
    totalPv: 7,
    totalUv: 3,
  });
  const subset = await store.getActionAnalytics({
    today: '2026-01-03',
    sinceDay: '2026-01-01',
    actions: ['planning'],
  });
  assert.equal(subset.rows.length, 1);
  assert.deepEqual(subset.overall, {
    todayPv: 2,
    todayUv: 1,
    rangePv: 3,
    rangeUv: 2,
    totalPv: 4,
    totalUv: 2,
  });
  const empty = await store.getActionAnalytics({ today: '2026-01-03', sinceDay: '2026-01-01', actions: [] });
  assert.deepEqual(empty, {
    rows: [],
    overall: { todayPv: 0, todayUv: 0, rangePv: 0, rangeUv: 0, totalPv: 0, totalUv: 0 },
  });

  assert.equal(await store.pruneAnalyticsEvents(1250), 3, '清理 3 条早于 1250 的事件');
  const afterPrune = await store.getActionAnalytics({
    today: '2026-01-03',
    sinceDay: '2026-01-01',
    actions: ['planning'],
  });
  assert.deepEqual(afterPrune.rows[0], {
    action: 'planning',
    todayPv: 0,
    todayUv: 0,
    rangePv: 0,
    rangeUv: 0,
    totalPv: 1,
    totalUv: 1,
  });
  // 默认 day = UTC dayKey(now)
  const evDefaultDay = await store.insertAnalyticsEvent({
    name: 'build',
    owner: 'u9',
    now: Date.UTC(2026, 0, 1, 4, 0, 0),
  });
  assert.equal(evDefaultDay.day, '2026-01-01');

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
        const res = (await pg.query(text, params as unknown[] | undefined)) as unknown as {
          rows: Record<string, unknown>[];
          rowCount?: number;
          affectedRows?: number;
        };
        return { rows: res.rows, rowCount: res.rowCount ?? res.affectedRows ?? res.rows.length };
      },
    });
    await runContract('postgres', store);
  } finally {
    await pg.close();
  }
});
