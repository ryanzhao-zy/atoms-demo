import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkspaceState,
  deriveHealPhase,
  deriveProbeHud,
  healDiffTarget,
  selectAwaitingApproval,
  selectLatestPlan,
  stageInputFromState,
  workspaceReducer,
  type WorkspaceState,
} from './workspace.ts';
import type { ProjectDetailDTO, ProjectDTO, SSEEvent, VersionDTO, VerifyIssue } from '../types.ts';

function makeProject(overrides: Partial<ProjectDTO> = {}): ProjectDTO {
  return {
    id: 'p1',
    slug: 'demo-slug',
    owner: 'o1',
    title: '极简待办清单',
    initialPrompt: '做一个极简待办清单',
    status: 'awaiting_approval',
    currentVersionId: null,
    activeRunId: null,
    publishMode: 'latest',
    publishedVersionId: null,
    isSeed: false,
    createdAt: 1,
    updatedAt: 2,
    versionCount: 0,
    ...overrides,
  };
}

function makeDetail(overrides: Partial<ProjectDetailDTO> = {}): ProjectDetailDTO {
  return {
    project: makeProject(),
    messages: [],
    versions: [],
    plans: [
      {
        id: 'plan-1',
        projectId: 'p1',
        version: 1,
        status: 'draft',
        plan: { title: '极简待办清单', summary: 's', features: ['a'], interactions: [] },
        editedByUser: false,
        createdAt: 1,
        approvedAt: null,
        expiresAt: 0,
      },
    ],
    ...overrides,
  };
}

function makeVersion(overrides: Partial<VersionDTO> = {}): VersionDTO {
  return {
    id: 'v1-id',
    projectId: 'p1',
    number: 1,
    kind: 'initial',
    summary: '已生成 v1',
    model: 'mock',
    promptTokens: 10,
    completionTokens: 20,
    durationMs: 900,
    parentId: null,
    createdAt: 10,
    html: '<html></html>',
    ...overrides,
  };
}

const sse = (event: Record<string, unknown>): SSEEvent => ({ ...event, v: 1, ts: Date.now() }) as unknown as SSEEvent;

test('workspace: 初始状态与 selectors', () => {
  const state = createWorkspaceState(makeDetail());
  assert.equal(state.previewVersionId, null);
  assert.equal(state.flow.kind, 'create');
  assert.equal(selectAwaitingApproval(state), true);
  assert.equal(selectLatestPlan(state)?.id, 'plan-1');
  const input = stageInputFromState(state);
  assert.equal(input.status, 'awaiting_approval');
  assert.equal(input.hasPlan, true);
  assert.equal(input.flow, 'create');

  const verifying = createWorkspaceState(
    makeDetail({
      project: makeProject({ status: 'verifying', activeRunId: 'run-1' }),
      versions: [makeVersion()],
    }),
  );
  assert.equal(verifying.previewVersionId, 'v1-id');
  assert.equal(verifying.flow.kind, 'create');

  const editFlow = createWorkspaceState(
    makeDetail({
      project: makeProject({ status: 'verifying', activeRunId: 'run-2' }),
      versions: [makeVersion(), makeVersion({ id: 'v2-id', number: 2, kind: 'edit' })],
    }),
  );
  assert.equal(editFlow.previewVersionId, 'v2-id');
  assert.equal(editFlow.flow.kind, 'edit');
});

test('workspace: 批准 → 构建 → 静态校验 → 探测 → 版本 → 就绪（完整归约）', () => {
  let state: WorkspaceState = createWorkspaceState(makeDetail());

  state = workspaceReducer(state, {
    type: 'run/start',
    kind: 'build',
    agent: 'alex',
    label: '全栈构建',
    flow: 'create',
  });
  assert.equal(state.run?.kind, 'build');
  assert.equal(selectAwaitingApproval(state), false);

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'plan_approved', planId: 'plan-1', edited: true, auto: false }),
  });
  assert.equal(selectLatestPlan(state)?.status, 'edited');
  assert.equal(state.flow.planApproved, true);

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'delta', agent: 'alex', text: '<!doctype html>' }),
  });
  state = workspaceReducer(state, { type: 'run/delta', text: '<html><body><button>x</button>' });
  assert.ok(state.run?.text.includes('<!doctype html>'));
  assert.ok(state.run?.text.includes('<button>'));

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'verify', stage: 'static', ok: true, issues: [] }),
  });
  assert.equal(state.flow.verifyStatic, 'ok');

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'probe_request', versionId: 'v1-id', windowMs: 2500 }),
  });
  assert.equal(state.previewVersionId, 'v1-id');
  assert.equal(state.flow.probeStarted, true);

  state = workspaceReducer(state, { type: 'run/probe-start', versionId: 'v1-id' });
  assert.equal(state.run?.kind, 'probe');
  assert.equal(state.flow.probeLocal, 'checking');

  state = workspaceReducer(state, { type: 'probe/checked', ok: true, issues: [] });
  assert.equal(state.flow.probeLocal, 'ok');

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'verify', stage: 'probe', ok: true, issues: [] }),
  });
  assert.equal(state.flow.verifyProbe, 'ok');

  state = workspaceReducer(state, { type: 'sse', event: sse({ type: 'version', version: makeVersion() }) });
  assert.equal(state.versions.length, 1);
  assert.equal(state.previewVersionId, 'v1-id');
  assert.equal(state.reveal?.versionId, 'v1-id');
  const firstTick = state.reveal?.tick ?? 0;
  assert.ok(firstTick > 0);

  state = workspaceReducer(state, { type: 'run/end' });
  assert.equal(state.run, null);
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'done', projectId: 'p1', status: 'ready', versionId: 'v1-id' }),
  });

  // 刷新详情：服务端计划已变为 edited；版本与消息替换
  state = workspaceReducer(state, {
    type: 'detail/loaded',
    detail: makeDetail({
      project: makeProject({ status: 'ready', currentVersionId: 'v1-id', versionCount: 1 }),
      versions: [makeVersion()],
      plans: [
        {
          id: 'plan-1',
          projectId: 'p1',
          version: 1,
          status: 'edited',
          plan: { title: '极简待办 Pro', summary: 's', features: ['a'], interactions: [] },
          editedByUser: true,
          createdAt: 1,
          approvedAt: 5,
          expiresAt: 0,
        },
      ],
      messages: [
        {
          id: 'm1',
          projectId: 'p1',
          role: 'assistant',
          kind: 'result',
          content: '已生成 v1',
          versionId: 'v1-id',
          createdAt: 9,
        },
      ],
    }),
  });
  assert.equal(state.project.status, 'ready');
  assert.equal(state.previewVersionId, 'v1-id');
  assert.equal(state.messages.length, 1);
  assert.equal(selectLatestPlan(state)?.plan.title, '极简待办 Pro');
  assert.equal(state.reveal?.tick, firstTick);
});

test('workspace: 探测失败 → Healer 自愈 → 新版本 → 复验通过', () => {
  const issue: VerifyIssue = { code: 'RUNTIME_ERROR', severity: 'blocker', message: 'TypeError: boom' };
  let state = createWorkspaceState(
    makeDetail({
      project: makeProject({ status: 'verifying', activeRunId: 'r1' }),
      versions: [makeVersion()],
    }),
  );

  state = workspaceReducer(state, { type: 'run/probe-start', versionId: 'v1-id' });
  state = workspaceReducer(state, { type: 'probe/checked', ok: false, issues: [issue] });
  assert.equal(state.flow.probeLocal, 'failed');
  assert.equal(state.flow.probeIssues[0]?.message, 'TypeError: boom');

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'verify', stage: 'probe', ok: false, issues: [issue] }),
  });
  assert.equal(state.flow.verifyProbe, 'failed');

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'stage', agent: 'healer', status: 'start', label: '自动修复' }),
  });
  assert.equal(state.flow.healStarted, true);
  assert.equal(state.run?.kind, 'heal');
  assert.equal(state.run?.agent, 'healer');

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'verify', stage: 'static', ok: true, issues: [] }),
  });
  assert.equal(state.flow.verifyStatic, 'ok');
  assert.equal(state.flow.probeIssues.length, 1, 'heal 的静态校验不应覆盖探测问题列表');

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'heal', trigger: 'probe', attempt: 1, ok: true }),
  });
  assert.equal(state.flow.healOk, true);
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'probe_request', versionId: 'v2-id', windowMs: 2500 }),
  });
  assert.equal(state.previewVersionId, 'v2-id');

  state = workspaceReducer(state, { type: 'run/probe-start', versionId: 'v2-id' });
  assert.equal(state.flow.probeLocal, 'checking');
  assert.equal(state.flow.verifyProbe, null, '重新探测应清掉旧的 verifyProbe 失败态');
  assert.equal(state.flow.healStarted, true);
  assert.equal(state.flow.healOk, true);
  assert.equal(state.flow.probeIssues.length, 1, '修复前的探测问题保留给 HealCard 展示');

  state = workspaceReducer(state, { type: 'probe/checked', ok: true, issues: [] });
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'verify', stage: 'probe', ok: true, issues: [] }),
  });
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'version', version: makeVersion({ id: 'v2-id', number: 2, kind: 'heal', parentId: 'v1-id' }) }),
  });
  const beforeTick = state.reveal?.tick ?? 0;
  assert.equal(state.versions.length, 2);
  assert.equal(state.versions[1]?.kind, 'heal');
  assert.equal(state.flow.verifyProbe, 'ok');
  assert.equal(state.flow.healOk, true);

  // 再次 version 事件（例如重连补发）tick 递增、版本不重复
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'version', version: makeVersion({ id: 'v2-id', number: 2, kind: 'heal', parentId: 'v1-id' }) }),
  });
  assert.equal(state.versions.length, 2);
  assert.equal(state.reveal?.tick, beforeTick + 1);
});

test('workspace: 自愈熔断 / 错误事件 / 取消与本地消息', () => {
  let state = createWorkspaceState(
    makeDetail({ project: makeProject({ status: 'verifying', activeRunId: 'r1' }), versions: [makeVersion()] }),
  );
  state = workspaceReducer(state, { type: 'run/probe-start', versionId: 'v1-id' });
  state = workspaceReducer(state, {
    type: 'probe/checked',
    ok: false,
    issues: [{ code: 'X', severity: 'blocker', message: 'err' }],
  });
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({
      type: 'verify',
      stage: 'probe',
      ok: false,
      issues: [{ code: 'X', severity: 'blocker', message: 'err' }],
    }),
  });
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'heal', trigger: 'probe', attempt: 1, ok: false }),
  });
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({
      type: 'error',
      code: 'HEAL_BUDGET_EXHAUSTED',
      message: '自检未通过，已达自愈上限',
      traceId: 'run-trace-9',
    }),
  });
  assert.equal(state.flow.healOk, false);
  assert.equal(state.flow.errorCode, 'HEAL_BUDGET_EXHAUSTED');
  assert.equal(state.flow.errorTraceId, 'run-trace-9');
  assert.ok(state.runError?.includes('自检未通过'));
  assert.equal(state.flow.verifyProbe, 'failed');
  state = workspaceReducer(state, { type: 'run/clear-error' });
  assert.equal(state.runError, null);

  state = workspaceReducer(state, { type: 'run/end' });
  state = workspaceReducer(state, {
    type: 'message/local',
    message: {
      id: 'local-1',
      projectId: 'p1',
      role: 'user',
      kind: 'edit',
      content: '加个搜索框',
      versionId: null,
      createdAt: 1,
    },
  });
  assert.equal(state.messages.length, 1);

  state = workspaceReducer(state, {
    type: 'plan/apply-draft',
    planId: 'plan-1',
    plan: { ...selectLatestPlan(state)!.plan, title: '极简待办 Pro' },
  });
  assert.equal(selectLatestPlan(state)?.plan.title, '极简待办 Pro');

  // 新 run 重置本轮信号
  state = workspaceReducer(state, {
    type: 'run/start',
    kind: 'edit',
    agent: 'editor',
    label: '迭代修改',
    flow: 'edit',
  });
  assert.equal(state.flow.kind, 'edit');
  assert.equal(state.flow.healStarted, false);
  assert.equal(state.flow.healOk, null);
  assert.equal(state.flow.probeIssues.length, 0);
  assert.equal(state.flow.verifyProbe, null);

  // preview/select 可切换历史版本
  state = workspaceReducer(state, { type: 'preview/select', versionId: 'v1-id' });
  assert.equal(state.previewVersionId, 'v1-id');
});

test('workspace: HUD / HealCard 阶段推导', () => {
  let state = createWorkspaceState(makeDetail());
  assert.equal(deriveProbeHud(state).phase, null);
  assert.equal(deriveHealPhase(state), null);

  state = workspaceReducer(state, { type: 'run/start', kind: 'build', agent: 'alex', label: '构建', flow: 'create' });
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'probe_request', versionId: 'v1-id', windowMs: 2500 }),
  });
  state = workspaceReducer(state, { type: 'run/probe-start', versionId: 'v1-id' });
  assert.equal(deriveProbeHud(state).phase, 'checking');
  assert.equal(state.flow.probeTick, 1);

  state = workspaceReducer(state, {
    type: 'probe/checked',
    ok: false,
    issues: [{ code: 'X', severity: 'blocker', message: 'boom' }],
  });
  assert.equal(deriveProbeHud(state).phase, 'failed');

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'stage', agent: 'healer', status: 'start', label: '自动修复' }),
  });
  assert.equal(deriveProbeHud(state).phase, 'healing');
  assert.equal(deriveHealPhase(state), 'healing');

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'heal', trigger: 'probe', attempt: 1, ok: true }),
  });
  assert.equal(deriveHealPhase(state), 'rechecking');

  state = workspaceReducer(state, { type: 'run/probe-start', versionId: 'v2-id' });
  assert.equal(state.flow.probeTick, 2);
  assert.equal(deriveProbeHud(state).phase, 'checking');
  assert.equal(deriveProbeHud(state).recheck, true);
  assert.equal(deriveHealPhase(state), 'rechecking');

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'verify', stage: 'probe', ok: true, issues: [] }),
  });
  assert.equal(deriveProbeHud(state).phase, 'ok');
  assert.equal(deriveHealPhase(state), 'healed');

  // 阻断：heal(ok:false) → blocked
  let blocked = createWorkspaceState(makeDetail({ project: makeProject({ status: 'verifying', activeRunId: 'r' }) }));
  blocked = workspaceReducer(blocked, { type: 'run/probe-start', versionId: 'v1-id' });
  blocked = workspaceReducer(blocked, {
    type: 'sse',
    event: sse({ type: 'heal', trigger: 'probe', attempt: 1, ok: false }),
  });
  assert.equal(deriveProbeHud(blocked).phase, 'blocked');
  assert.equal(deriveHealPhase(blocked), 'blocked');
});

test('workspace: Healer 修复明细目标 + 取消动作', () => {
  let state = createWorkspaceState(
    makeDetail({ project: makeProject({ status: 'verifying', activeRunId: 'r1' }), versions: [makeVersion()] }),
  );
  state = workspaceReducer(state, { type: 'run/probe-start', versionId: 'v1-id' });
  assert.equal(state.flow.probeVersionId, 'v1-id');
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'stage', agent: 'healer', status: 'start', label: '自动修复' }),
  });
  assert.equal(state.flow.healFromVersionId, 'v1-id');
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'version', version: makeVersion({ id: 'v2-id', number: 2, kind: 'heal', parentId: 'v1-id' }) }),
  });
  assert.equal(state.flow.healVersionId, 'v2-id');
  assert.deepEqual(healDiffTarget(state), { fromId: 'v1-id', toId: 'v2-id' });

  state = workspaceReducer(state, { type: 'run/cancelled' });
  assert.ok(state.runError?.includes('已取消本次生成'));
  assert.equal(state.flow.errorCode, 'CANCELLED');
  assert.ok(state.runError?.includes('保留'));

  // 新 run 清空 heal diff 目标
  state = workspaceReducer(state, { type: 'run/start', kind: 'edit', agent: 'editor', label: '迭代', flow: 'edit' });
  assert.equal(healDiffTarget(state), null);
  assert.equal(state.flow.probeVersionId, null);
});

test('workspace: 统一对话 intent 事件（chat 只读回答 / edit 迭代修改）', () => {
  let state = createWorkspaceState(
    makeDetail({
      project: makeProject({ status: 'ready', currentVersionId: 'v1-id' }),
      versions: [makeVersion()],
    }),
  );
  state = workspaceReducer(state, {
    type: 'run/start',
    kind: 'chat',
    agent: 'mike',
    label: '项目助理',
    flow: 'edit',
  });
  assert.equal(state.run?.kind, 'chat');
  assert.equal(state.project.status, 'ready');

  state = workspaceReducer(state, { type: 'sse', event: sse({ type: 'intent', intent: 'chat' }) });
  assert.equal(state.run?.kind, 'chat');
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'delta', agent: 'mike', text: '目前有这些功能' }),
  });
  assert.equal(state.run?.text, '目前有这些功能');
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'done', projectId: 'p1', status: 'ready' }),
  });
  assert.equal(state.project.status, 'ready');
  state = workspaceReducer(state, { type: 'run/end' });

  state = workspaceReducer(state, {
    type: 'run/start',
    kind: 'chat',
    agent: 'mike',
    label: '项目助理',
    flow: 'edit',
  });
  state = workspaceReducer(state, { type: 'sse', event: sse({ type: 'intent', intent: 'edit' }) });
  assert.equal(state.run?.kind, 'edit');
  assert.equal(state.run?.agent, 'editor');
  assert.equal(state.project.status, 'building');
});

test('workspace: verify(stage=server) 只记后端验收结论，不冒充客户端自检完成', () => {
  let state = createWorkspaceState(makeDetail());
  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({
      type: 'verify',
      stage: 'server',
      ok: false,
      issues: [{ code: 'EGRESS_ATTEMPT', severity: 'blocker', message: '尝试加载 1 个外部资源' }],
    }),
  });
  assert.equal(state.flow.verifyServer, 'failed');
  assert.equal(state.flow.probeStarted, false, '后端验收不应把探测标记为已开始');
  assert.equal(state.flow.verifyProbe, null);

  state = workspaceReducer(state, {
    type: 'sse',
    event: sse({ type: 'verify', stage: 'server', ok: true, issues: [] }),
  });
  assert.equal(state.flow.verifyServer, 'ok');
  assert.equal(state.flow.verifyProbe, null);
});
