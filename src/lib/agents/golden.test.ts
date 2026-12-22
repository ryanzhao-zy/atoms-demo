import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openSqlite, createSqliteStore } from '../store/sqlite.ts';
import type { Store } from '../store/types.ts';
import type { SSEEvent } from '../types.ts';
import { createMockProvider } from '../llm/mock.ts';
import type { ChatChunk, ChatRequest, LLMProvider } from '../llm/types.ts';
import { verifyBaseHtml } from '../contracts/golden-fixtures.ts';
import { runEdit, runManualHeal, runPlanning, runProbeResult, runReplan, type Deps } from './orchestrator.ts';

const signal = () => new AbortController().signal;
const types = (events: SSEEvent[]) => events.map((e) => e.type);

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

const validFencedHtml = '```html\n' + verifyBaseHtml + '\n```';
const invalidFencedHtml = '```html\n<!doctype html><html><body><h1>坏产物</h1></body></html>\n```';

/** 脚本化 Provider：build / heal 阶段依次返回给定输出，其余阶段委托 Mock */
function scriptedProvider(
  buildOutputs: string[],
  opts: { abortOn?: 'triage' | 'plan' | 'blueprint' } = {},
): LLMProvider {
  const mock = createMockProvider({ chunkDelayMs: 0, chunkSize: 4000 });
  let buildCall = 0;
  return {
    name: 'golden-scripted',
    async *streamChat(req: ChatRequest): AsyncGenerator<ChatChunk> {
      if (opts.abortOn && req.purpose === opts.abortOn) {
        const err = new Error('请求已取消');
        err.name = 'AbortError';
        throw err;
      }
      if (req.purpose === 'build' || req.purpose === 'heal') {
        const text = buildOutputs[Math.min(buildCall, buildOutputs.length - 1)];
        buildCall += 1;
        yield { type: 'text', text };
        yield { type: 'usage', promptTokens: 10, completionTokens: 20 };
        return;
      }
      yield* mock.streamChat(req);
    },
  };
}

/** 用 mock provider 走 fast 模式到 ready，返回项目 */
async function toReady(deps: Deps, store: Store) {
  const project = (await store.getProject('p1'))!;
  await runPlanning(
    deps,
    { project, prompt: project.initialPrompt, mode: 'fast', runId: 'run-plan' },
    () => {},
    signal(),
  );
  const p = (await store.getProject('p1'))!;
  const versions = await store.listVersions('p1');
  await runProbeResult(
    deps,
    { project: p, candidate: versions[versions.length - 1], ok: true, issues: [], runId: 'run-plan' },
    () => {},
    signal(),
  );
  return (await store.getProject('p1'))!;
}

test('[golden:ORCH-01] fast 模式：自动批准 → 构建 → verifying + probe_request → probe ok → ready', async () => {
  const { store, deps, project } = await setup();
  const events: SSEEvent[] = [];
  await runPlanning(
    deps,
    { project, prompt: project.initialPrompt, mode: 'fast', runId: 'run-plan' },
    (e) => events.push(e),
    signal(),
  );
  const t = types(events);
  assert.ok(t.includes('plan_draft'));
  const approved = events.find((e) => e.type === 'plan_approved');
  assert.ok(approved && approved.type === 'plan_approved' && approved.auto === true && approved.edited === false);
  assert.ok(events.some((e) => e.type === 'verify' && e.stage === 'static' && e.ok));
  assert.ok(events.some((e) => e.type === 'probe_request'));
  const done = events.find((e) => e.type === 'done');
  assert.ok(done && done.type === 'done' && done.status === 'verifying');
  assert.ok(!t.includes('error'));

  const plan = (await store.getLatestPlan('p1'))!;
  assert.equal(plan.status, 'approved');
  assert.ok(plan.approvedAt);
  let p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'verifying');
  assert.equal(p.activeRunId, 'run-plan');
  assert.equal(p.title, plan.plan.title);
  const versions = await store.listVersions('p1');
  assert.equal(versions.length, 1);
  assert.equal(versions[0].kind, 'initial');

  const probeEvents: SSEEvent[] = [];
  await runProbeResult(
    deps,
    { project: p, candidate: versions[0], ok: true, issues: [], runId: 'run-plan' },
    (e) => probeEvents.push(e),
    signal(),
  );
  p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'ready');
  assert.equal(p.currentVersionId, versions[0].id);
  assert.ok(probeEvents.some((e) => e.type === 'version'));

  const kinds = (await store.listRuns({ projectId: 'p1' })).map((r) => r.kind);
  for (const k of ['triage', 'plan', 'build', 'validate', 'probe'] as const) {
    assert.ok(kinds.includes(k), `runs 缺少 ${k}`);
  }
});

test('[golden:ORCH-02] replan：新计划版本 + 旧计划 superseded，仍停在 awaiting_approval', async () => {
  const { store, deps, project } = await setup();
  await runPlanning(
    deps,
    { project, prompt: project.initialPrompt, mode: 'review', runId: 'run-plan' },
    () => {},
    signal(),
  );
  const v1 = (await store.getLatestPlan('p1'))!;
  assert.equal(v1.version, 1);
  const moved = await store.casUpdateProject(
    'p1',
    { status: 'awaiting_approval', activeRunId: null },
    { status: 'planning', activeRunId: 'run-replan' },
  );
  assert.equal(moved, true);
  const p = (await store.getProject('p1'))!;
  const events: SSEEvent[] = [];
  await runReplan(deps, { project: p, prompt: p.initialPrompt, runId: 'run-replan' }, (e) => events.push(e), signal());
  assert.ok(events.some((e) => e.type === 'plan_draft'));
  const done = events.find((e) => e.type === 'done');
  assert.ok(done && done.type === 'done' && done.status === 'awaiting_approval');

  const plans = await store.listPlans('p1');
  assert.equal(plans.length, 2);
  assert.equal(plans[0].status, 'superseded');
  assert.equal(plans[1].status, 'draft');
  assert.equal(plans[1].version, 2);
  const after = (await store.getProject('p1'))!;
  assert.equal(after.status, 'awaiting_approval');
  assert.equal(after.activeRunId, null);
  assert.ok((await store.listRuns({ projectId: 'p1', runId: 'run-replan' })).some((r) => r.kind === 'plan'));
});

test('[golden:ORCH-03] 静态校验失败 → 回灌修复 ≤1 次 → 通过并入版本', async () => {
  const { store, project } = await setup();
  const deps: Deps = { store, provider: scriptedProvider([invalidFencedHtml, validFencedHtml]) };
  const events: SSEEvent[] = [];
  await runPlanning(
    deps,
    { project, prompt: project.initialPrompt, mode: 'fast', runId: 'run-plan' },
    (e) => events.push(e),
    signal(),
  );
  const verifies = events.filter((e) => e.type === 'verify' && e.stage === 'static');
  assert.equal(verifies.length, 2);
  assert.ok(verifies[0]?.type === 'verify' && verifies[0].ok === false);
  assert.ok(verifies[1]?.type === 'verify' && verifies[1].ok === true);
  assert.ok(events.some((e) => e.type === 'probe_request'));
  assert.ok(!events.some((e) => e.type === 'error'));

  const p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'verifying');
  const versions = await store.listVersions('p1');
  assert.equal(versions.length, 1);
  assert.ok((await store.getVersion(versions[0].id))!.html.includes('待办清单'));

  const runs = await store.listRuns({ projectId: 'p1' });
  const validateRuns = runs.filter((r) => r.kind === 'validate');
  assert.equal(validateRuns.length, 2);
  assert.equal(validateRuns.filter((r) => r.status === 'failed').length, 1);
  assert.ok(
    runs.some((r) => r.kind === 'heal'),
    '静态重试的 LLM 调用落 runs(kind=heal)',
  );
});

test('[golden:ORCH-04] 静态校验重试耗尽 → error(RETRY_EXHAUSTED) + 配额返还', async () => {
  const { store, project } = await setup();
  const deps: Deps = { store, provider: scriptedProvider([invalidFencedHtml]) };
  assert.equal((await store.consumeQuota('o1', 1)).ok, true);
  const events: SSEEvent[] = [];
  await runPlanning(
    deps,
    { project, prompt: project.initialPrompt, mode: 'fast', runId: 'run-plan' },
    (e) => events.push(e),
    signal(),
  );
  assert.ok(events.some((e) => e.type === 'error' && e.code === 'RETRY_EXHAUSTED'));
  const done = events.find((e) => e.type === 'done');
  assert.ok(done && done.type === 'done' && done.status === 'error');
  const p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'error');
  assert.equal(p.activeRunId, null);
  assert.equal((await store.listVersions('p1')).length, 0);
  const validateRuns = (await store.listRuns({ projectId: 'p1' })).filter((r) => r.kind === 'validate');
  assert.equal(validateRuns.length, 2);
  assert.ok(validateRuns.every((r) => r.status === 'failed'));
  assert.equal((await store.consumeQuota('o1', 1)).ok, true, '失败后配额已返还');
});

test('[golden:ORCH-05] 自愈熔断：有旧版本时保留 current（ready）并标注自检未通过', async () => {
  const { store, deps } = await setup();
  let p = await toReady(deps, store);
  const v1 = p.currentVersionId!;
  const current = (await store.getVersion(v1))!;
  const moved = await store.casUpdateProject(
    'p1',
    { status: 'ready', activeRunId: null },
    { status: 'building', activeRunId: 'run-edit' },
  );
  assert.equal(moved, true);
  await store.addMessage({ projectId: 'p1', role: 'user', kind: 'edit', content: '注入一个 bug 让页面报错' });
  await runEdit(
    deps,
    {
      project: { ...p, status: 'building', activeRunId: 'run-edit' },
      current,
      instruction: '注入一个 bug 让页面报错',
      runId: 'run-edit',
    },
    () => {},
    signal(),
  );
  let versions = await store.listVersions('p1');
  assert.equal(versions.length, 2);
  p = (await store.getProject('p1'))!;

  await runProbeResult(
    deps,
    {
      project: p,
      candidate: versions[1],
      ok: false,
      issues: [{ code: 'RUNTIME_ERROR', severity: 'blocker', message: 'MOCK_RUNTIME_BUG' }],
      runId: 'run-edit',
    },
    () => {},
    signal(),
  );
  versions = await store.listVersions('p1');
  assert.equal(versions.length, 3);
  assert.equal(versions[2].kind, 'heal');
  p = (await store.getProject('p1'))!;

  const ev: SSEEvent[] = [];
  await runProbeResult(
    deps,
    {
      project: p,
      candidate: versions[2],
      ok: false,
      issues: [{ code: 'RUNTIME_ERROR', severity: 'blocker', message: 'still broken' }],
      runId: 'run-edit',
    },
    (e) => ev.push(e),
    signal(),
  );
  assert.ok(ev.some((e) => e.type === 'error' && e.code === 'HEAL_BUDGET_EXHAUSTED'));
  const done = ev.find((e) => e.type === 'done');
  assert.ok(done && done.type === 'done' && done.status === 'ready');
  const after = (await store.getProject('p1'))!;
  assert.equal(after.status, 'ready');
  assert.equal(after.currentVersionId, v1, '保留旧版本为 current');
  assert.equal(after.activeRunId, null);
  assert.ok((await store.listMessages('p1')).some((m) => m.content.includes('已保留上一版本')));
  assert.equal((await store.listVersions('p1')).length, 3);
});

test('[golden:ORCH-06] 取消：规划中 Abort → error(CANCELLED) + 配额返还', async () => {
  const { store, project } = await setup();
  const deps: Deps = { store, provider: scriptedProvider([], { abortOn: 'triage' }) };
  assert.equal((await store.consumeQuota('o1', 1)).ok, true);
  const events: SSEEvent[] = [];
  await runPlanning(
    deps,
    { project, prompt: project.initialPrompt, mode: 'review', runId: 'run-plan' },
    (e) => events.push(e),
    signal(),
  );
  assert.ok(events.some((e) => e.type === 'error' && e.code === 'CANCELLED'));
  const done = events.find((e) => e.type === 'done');
  assert.ok(done && done.type === 'done' && done.status === 'error');
  const p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'error');
  assert.equal(p.activeRunId, null);
  assert.equal((await store.consumeQuota('o1', 1)).ok, true, '取消后配额已返还');
});

test('[golden:ORCH-07] 手动修复：ready → healing → verifying + probe_request → probe ok → ready', async () => {
  const { store, deps } = await setup();
  const p0 = await toReady(deps, store);
  const v1 = p0.currentVersionId!;
  const current = (await store.getVersion(v1))!;
  const moved = await store.casUpdateProject(
    'p1',
    { status: 'ready', activeRunId: null },
    { status: 'healing', activeRunId: 'run-heal' },
  );
  assert.equal(moved, true);
  const events: SSEEvent[] = [];
  await runManualHeal(
    deps,
    {
      project: { ...p0, status: 'healing', activeRunId: 'run-heal' },
      current,
      error: { message: '手动报错' },
      runId: 'run-heal',
    },
    (e) => events.push(e),
    signal(),
  );
  assert.ok(events.some((e) => e.type === 'heal' && e.ok === true));
  const probe = events.find((e) => e.type === 'probe_request');
  assert.ok(probe && probe.type === 'probe_request');
  const done = events.find((e) => e.type === 'done');
  assert.ok(done && done.type === 'done' && done.status === 'verifying');

  const versions = await store.listVersions('p1');
  assert.equal(versions.length, 2);
  assert.equal(versions[1].kind, 'heal');
  assert.equal(versions[1].parentId, v1);
  assert.equal(probe.versionId, versions[1].id);

  const p1 = (await store.getProject('p1'))!;
  assert.equal(p1.status, 'verifying');
  await runProbeResult(
    deps,
    { project: p1, candidate: versions[1], ok: true, issues: [], runId: 'run-heal' },
    () => {},
    signal(),
  );
  const p2 = (await store.getProject('p1'))!;
  assert.equal(p2.status, 'ready');
  assert.equal(p2.currentVersionId, versions[1].id);
});
