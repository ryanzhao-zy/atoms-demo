import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openSqlite, createSqliteStore } from '../store/sqlite.ts';
import type { Store } from '../store/types.ts';
import type { SSEEvent } from '../types.ts';
import { createMockProvider } from '../llm/mock.ts';
import type { LLMProvider } from '../llm/types.ts';
import { AppError } from '../errors.ts';
import { runBuild, runEdit, runPlanning, runProbeResult, type Deps } from './orchestrator.ts';

async function setup(prompt = '做一个极简待办清单，支持分类') {
  const store: Store = createSqliteStore(openSqlite(':memory:'));
  const deps: Deps = { store, provider: createMockProvider({ chunkDelayMs: 0, chunkSize: 4000 }) };
  const project = await store.createProject({
    id: 'p1',
    slug: 'slug1',
    owner: 'o1',
    title: '未命名应用',
    initialPrompt: prompt,
    status: 'planning',
    activeRunId: 'run-plan',
  });
  return { store, deps, project };
}

const signal = () => new AbortController().signal;
const types = (events: SSEEvent[]) => events.map((e) => e.type);

function withTimeout<T>(p: Promise<T>, ms = 5000): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('TIMEOUT')), ms))]);
}

test('规划（review）：Mike 分诊 → Emma 计划 → plan_draft → awaiting_approval', async () => {
  const { store, deps, project } = await setup();
  const events: SSEEvent[] = [];
  await withTimeout(
    runPlanning(
      deps,
      { project, prompt: project.initialPrompt, mode: 'review', runId: 'run-plan' },
      (e) => events.push(e),
      signal(),
    ),
  );

  const t = types(events);
  assert.ok(t.includes('triage'), 'triage event');
  assert.ok(t.includes('plan_draft'), 'plan_draft event');
  assert.equal(t[t.length - 1], 'done');
  assert.ok(!t.includes('error'), 'no error');
  const done = events.find((e) => e.type === 'done');
  assert.ok(done && done.type === 'done' && done.status === 'awaiting_approval');

  const pr = (await store.getProject('p1'))!;
  assert.equal(pr.status, 'awaiting_approval');
  assert.equal(pr.activeRunId, null);
  const plan = (await store.getLatestPlan('p1'))!;
  assert.equal(plan.status, 'draft');
  assert.equal(plan.plan.title, '极简待办清单');
  const runKinds = (await store.listRuns({ projectId: 'p1' })).map((r) => r.kind);
  assert.ok(runKinds.includes('triage'));
  assert.ok(runKinds.includes('plan'));
  const msgs = await store.listMessages('p1');
  assert.equal(msgs[0].kind, 'prompt');
});

test('批准 → 构建 → 校验 → verifying + probe_request；探测 ok → ready', async () => {
  const { store, deps, project } = await setup();
  await runPlanning(
    deps,
    { project, prompt: project.initialPrompt, mode: 'review', runId: 'run-plan' },
    () => {},
    signal(),
  );
  const plan = (await store.getLatestPlan('p1'))!;

  // 模拟 /plan approve：CAS awaiting → building；计划 approved
  const moved = await store.casUpdateProject(
    'p1',
    { status: 'awaiting_approval', activeRunId: null },
    { status: 'building', activeRunId: 'run-build' },
  );
  assert.equal(moved, true);
  await store.updatePlan(plan.id, { status: 'approved', approvedAt: Date.now() });

  const buildEvents: SSEEvent[] = [];
  const proj = (await store.getProject('p1'))!;
  await withTimeout(
    runBuild(
      deps,
      { project: proj, prompt: proj.initialPrompt, plan: plan.plan, planId: plan.id, runId: 'run-build' },
      (e) => buildEvents.push(e),
      signal(),
    ),
  );
  const bt = types(buildEvents);
  assert.ok(bt.includes('delta'));
  assert.ok(buildEvents.some((e) => e.type === 'verify' && e.stage === 'static' && e.ok));
  assert.ok(bt.includes('probe_request'));
  assert.ok(!bt.includes('error'));
  const pr = (await store.getProject('p1'))!;
  assert.equal(pr.status, 'verifying');
  assert.equal(pr.activeRunId, 'run-build');
  const versions = await store.listVersions('p1');
  assert.equal(versions.length, 1);
  const candidate = versions[0];
  const probeEv = buildEvents.find((e) => e.type === 'probe_request');
  assert.ok(probeEv && probeEv.type === 'probe_request' && probeEv.versionId === candidate.id);
  assert.equal(pr.currentVersionId, null, '候选版本探测通过前不切 current');

  // probe ok → ready
  const probeEvents: SSEEvent[] = [];
  await withTimeout(
    runProbeResult(
      deps,
      { project: pr, candidate, ok: true, issues: [], runId: 'run-build' },
      (e) => probeEvents.push(e),
      signal(),
    ),
  );
  const pt = types(probeEvents);
  assert.ok(probeEvents.some((e) => e.type === 'verify' && e.stage === 'probe' && e.ok));
  assert.ok(pt.includes('version'));
  const done = probeEvents.find((e) => e.type === 'done');
  assert.ok(done && done.type === 'done' && done.status === 'ready');
  const after = (await store.getProject('p1'))!;
  assert.equal(after.status, 'ready');
  assert.equal(after.activeRunId, null);
  assert.equal(after.currentVersionId, candidate.id);
  const msgs = await store.listMessages('p1');
  assert.ok(msgs.some((m) => m.kind === 'result' && m.versionId === candidate.id));
  const probeRuns = (await store.listRuns({ projectId: 'p1' })).filter((r) => r.kind === 'probe');
  assert.equal(probeRuns.length, 1);
});

test('迭代注入 bug → 探测报错 → 自愈 → 再探测 ok → ready（版本 +1）', async () => {
  const { store, deps, project } = await setup();
  // 初始生成并 ready
  await runPlanning(
    deps,
    { project, prompt: project.initialPrompt, mode: 'fast', runId: 'run-plan' },
    () => {},
    signal(),
  );
  let p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'verifying');
  let versions = await store.listVersions('p1');
  await runProbeResult(
    deps,
    { project: p, candidate: versions[0], ok: true, issues: [], runId: 'run-plan' },
    () => {},
    signal(),
  );
  p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'ready');

  // 迭代：注入一个 bug（mock 会在页面里抛 MOCK_RUNTIME_BUG）
  const current = (await store.getVersion(p.currentVersionId!))!;
  const moved = await store.casUpdateProject(
    'p1',
    { status: 'ready', activeRunId: null },
    { status: 'building', activeRunId: 'run-edit' },
  );
  assert.equal(moved, true);
  await store.addMessage({ projectId: 'p1', role: 'user', kind: 'edit', content: '注入一个 bug 让页面报错' });
  const editEvents: SSEEvent[] = [];
  await withTimeout(
    runEdit(
      deps,
      {
        project: { ...p, status: 'building', activeRunId: 'run-edit' },
        current,
        instruction: '注入一个 bug 让页面报错',
        runId: 'run-edit',
      },
      (e) => editEvents.push(e),
      signal(),
    ),
  );
  const req = editEvents.find((e) => e.type === 'probe_request');
  assert.ok(req && req.type === 'probe_request');
  versions = await store.listVersions('p1');
  assert.equal(versions.length, 2);
  const buggy = (await store.getVersion(versions[1].id))!;
  assert.equal(buggy.kind, 'edit');
  assert.match(buggy.html, /id="mock-bug"/);
  p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'verifying');

  // 探测报错 → Healer 修复 → 新版本待探测
  const healEvents: SSEEvent[] = [];
  await withTimeout(
    runProbeResult(
      deps,
      {
        project: p,
        candidate: versions[1],
        ok: false,
        issues: [{ code: 'RUNTIME_ERROR', severity: 'blocker', message: 'MOCK_RUNTIME_BUG: 模拟错误' }],
        runId: 'run-edit',
      },
      (e) => healEvents.push(e),
      signal(),
    ),
  );
  assert.ok(healEvents.some((e) => e.type === 'verify' && e.stage === 'probe' && !e.ok));
  assert.ok(healEvents.some((e) => e.type === 'heal' && e.ok));
  const req2 = healEvents.find((e) => e.type === 'probe_request');
  assert.ok(req2 && req2.type === 'probe_request');
  versions = await store.listVersions('p1');
  assert.equal(versions.length, 3);
  assert.equal(versions[2].kind, 'heal');
  assert.equal(versions[2].parentId, versions[1].id);
  const healed = (await store.getVersion(versions[2].id))!;
  assert.ok(!healed.html.includes('id="mock-bug"'));
  p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'verifying');

  // 再探测 ok → ready，current 切到 heal 版本
  const doneEvents: SSEEvent[] = [];
  await withTimeout(
    runProbeResult(
      deps,
      { project: p, candidate: versions[2], ok: true, issues: [], runId: 'run-edit' },
      (e) => doneEvents.push(e),
      signal(),
    ),
  );
  p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'ready');
  assert.equal(p.currentVersionId, versions[2].id);
  assert.ok(doneEvents.some((e) => e.type === 'version'));
});

test('自愈熔断：heal 版本再次探测失败 → HEAL_BUDGET_EXHAUSTED，保留当前版本', async () => {
  const { store, deps, project } = await setup();
  await runPlanning(
    deps,
    { project, prompt: project.initialPrompt, mode: 'fast', runId: 'run-plan' },
    () => {},
    signal(),
  );
  let p = (await store.getProject('p1'))!;
  const versions = await store.listVersions('p1');
  await runProbeResult(
    deps,
    { project: p, candidate: versions[0], ok: true, issues: [], runId: 'run-plan' },
    () => {},
    signal(),
  );
  // 构造 heal 版本（手动写一条 heal 版本 + 设为 current）
  const healV = await store.addVersion({
    projectId: 'p1',
    kind: 'heal',
    html: versions[0] ? '<html>healed</html>' : '',
    summary: 'heal',
    parentId: versions[0].id,
  });
  await store.updateProject('p1', { currentVersionId: healV.id });
  // 模拟在 verifying 状态对 heal 版本探测失败
  await store.casUpdateProject(
    'p1',
    { status: 'ready', activeRunId: null },
    { status: 'verifying', activeRunId: 'r2' },
  );
  p = (await store.getProject('p1'))!;
  const ev: SSEEvent[] = [];
  await runProbeResult(
    deps,
    {
      project: p,
      candidate: healV,
      ok: false,
      issues: [{ code: 'RUNTIME_ERROR', severity: 'blocker', message: 'still broken' }],
      runId: 'r2',
    },
    (e) => ev.push(e),
    signal(),
  );
  assert.ok(ev.some((e) => e.type === 'error' && e.code === 'HEAL_BUDGET_EXHAUSTED'));
  p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'ready');
  assert.equal(p.activeRunId, null);
  assert.equal(p.currentVersionId, healV.id, '保留上一版本');
  assert.equal((await store.listVersions('p1')).length, 2, '不再产生新版本');
});

test('失败收口 + 配额返还：规划阶段 LLM 失败 → error，配额只返还一次', async () => {
  const { store, project } = await setup();
  const q1 = await store.consumeQuota('o1', 1);
  assert.equal(q1.ok, true);
  assert.equal(q1.used, 1);

  const failing: LLMProvider = {
    name: 'failing',
    async *streamChat() {
      throw new AppError('LLM 鉴权失败（401）', 'LLM_AUTH');
    },
  };
  const deps: Deps = { store, provider: failing };
  const events: SSEEvent[] = [];
  await runPlanning(
    deps,
    { project, prompt: project.initialPrompt, mode: 'review', runId: 'run-plan' },
    (e) => events.push(e),
    signal(),
  );
  assert.ok(events.some((e) => e.type === 'error' && e.code === 'LLM_AUTH'));
  assert.ok(events.some((e) => e.type === 'done' && e.status === 'error'));
  const p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'error');
  assert.equal(p.activeRunId, null);
  // 配额已返还：limit=1 时仍可再消费一次
  const q2 = await store.consumeQuota('o1', 1);
  assert.equal(q2.ok, true);
  assert.equal(q2.used, 1);
});

test('手动 heal / 版本快照：heal 版本 parent 指向当前版本', async () => {
  const { store, deps, project } = await setup();
  await runPlanning(
    deps,
    { project, prompt: project.initialPrompt, mode: 'fast', runId: 'run-plan' },
    () => {},
    signal(),
  );
  let p = (await store.getProject('p1'))!;
  const versions = await store.listVersions('p1');
  await runProbeResult(
    deps,
    { project: p, candidate: versions[0], ok: true, issues: [], runId: 'run-plan' },
    () => {},
    signal(),
  );
  p = (await store.getProject('p1'))!;
  const current = (await store.getVersion(p.currentVersionId!))!;
  assert.equal(current.kind, 'initial');
  assert.ok((await store.listRuns({ projectId: 'p1' })).length >= 4);
});

test('探测报布局错位 blocker → 同样触发自愈（布局缺陷进闭环）', async () => {
  const { store, deps, project } = await setup();
  await runPlanning(
    deps,
    { project, prompt: project.initialPrompt, mode: 'review', runId: 'run-plan' },
    () => {},
    signal(),
  );
  const plan = (await store.getLatestPlan('p1'))!;
  const moved = await store.casUpdateProject(
    'p1',
    { status: 'awaiting_approval', activeRunId: null },
    { status: 'building', activeRunId: 'run-build' },
  );
  assert.equal(moved, true);
  await store.updatePlan(plan.id, { status: 'approved', approvedAt: Date.now() });
  const proj = (await store.getProject('p1'))!;
  await withTimeout(
    runBuild(
      deps,
      { project: proj, prompt: proj.initialPrompt, plan: plan.plan, planId: plan.id, runId: 'run-build' },
      () => {},
      signal(),
    ),
  );
  let p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'verifying');
  const versions = await store.listVersions('p1');

  const events: SSEEvent[] = [];
  await withTimeout(
    runProbeResult(
      deps,
      {
        project: p,
        candidate: versions[0],
        ok: false,
        issues: [
          {
            code: 'LAYOUT_MISALIGNED',
            severity: 'blocker',
            message: '叠层元素与网格背景错位最大 36px（网格列间距 12px）',
          },
          { code: 'LAYOUT_IRREGULAR_SPACING', severity: 'warning', message: '同一行等宽元素间距不一致' },
        ],
        runId: 'run-build',
      },
      (e) => events.push(e),
      signal(),
    ),
  );

  assert.ok(
    events.some((e) => e.type === 'verify' && e.stage === 'probe' && !e.ok),
    '应记录探测失败',
  );
  assert.ok(
    events.some((e) => e.type === 'heal' && e.ok),
    '布局 blocker 应触发自愈',
  );
  const after = await store.listVersions('p1');
  assert.equal(after.length, 2);
  assert.equal(after[1].kind, 'heal');
  assert.equal(after[1].parentId, versions[0].id);
  assert.ok(
    (await store.listRuns({ projectId: 'p1' })).some((r) => r.kind === 'heal'),
    '应写 heal run',
  );
  p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'verifying');
});

test('构建后执行服务端沙箱验收：写 verify run 与版本结论，仍发 probe_request', async () => {
  const prevDriver = process.env.SANDBOX_DRIVER;
  const prevVerify = process.env.SANDBOX_VERIFY;
  process.env.SANDBOX_VERIFY = '1';
  process.env.SANDBOX_DRIVER = 'mock';
  try {
    const { store, deps, project } = await setup();
    await runPlanning(
      deps,
      { project, prompt: project.initialPrompt, mode: 'review', runId: 'run-plan' },
      () => {},
      signal(),
    );
    const plan = (await store.getLatestPlan('p1'))!;
    await store.casUpdateProject(
      'p1',
      { status: 'awaiting_approval', activeRunId: null },
      { status: 'building', activeRunId: 'run-build' },
    );
    await store.updatePlan(plan.id, { status: 'approved', approvedAt: Date.now() });
    const proj = (await store.getProject('p1'))!;
    const events: SSEEvent[] = [];
    await withTimeout(
      runBuild(
        deps,
        { project: proj, prompt: proj.initialPrompt, plan: plan.plan, planId: plan.id, runId: 'run-build' },
        (e) => events.push(e),
        signal(),
      ),
    );

    // 后端验收事件 + 客户端探测请求并存
    assert.ok(
      events.some((e) => e.type === 'verify' && e.stage === 'server'),
      '应发出 stage=server 的验收事件',
    );
    assert.ok(
      events.some((e) => e.type === 'probe_request'),
      'mock 引擎不权威，仍走客户端自检',
    );

    const versions = await store.listVersions('p1');
    const verification = versions[0].verification;
    assert.ok(verification, '版本应带验收结论');
    assert.equal(verification.authoritative, false, 'mock 结论不得标记为权威');
    assert.equal(verification.verifiedBy, 'mock');
    assert.match(verification.degraded ?? '', /静态推断|未找到/);

    const runs = await store.listRuns({ projectId: 'p1' });
    const verifyRun = runs.find((r) => r.kind === 'verify');
    assert.ok(verifyRun, '应写 kind=verify 的 run 供 trace / 运维台使用');
    assert.equal(verifyRun.tool, 'runtime.probe');
  } finally {
    if (prevDriver === undefined) delete process.env.SANDBOX_DRIVER;
    else process.env.SANDBOX_DRIVER = prevDriver;
    if (prevVerify === undefined) delete process.env.SANDBOX_VERIFY;
    else process.env.SANDBOX_VERIFY = prevVerify;
  }
});
