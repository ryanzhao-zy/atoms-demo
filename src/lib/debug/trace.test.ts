import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDebugTrace } from './trace.ts';
import { PROMPT_VERSION } from '../contracts/policy.ts';
import { summarizeProjectTraces, traceActionLabel, TRACE_KIND_LABELS } from '../traces.ts';
import type { MessageDTO, PlanDTO, ProjectDTO, RunDTO, VersionMetaDTO } from '../types.ts';

function makeProject(overrides: Partial<ProjectDTO> = {}): ProjectDTO {
  return {
    id: 'p1',
    slug: 'demo-slug',
    owner: 'o1',
    title: '极简待办清单',
    initialPrompt: '做一个极简待办清单',
    status: 'ready',
    currentVersionId: 'v1-id',
    activeRunId: null,
    publishMode: 'latest',
    publishedVersionId: null,
    isSeed: false,
    createdAt: 1,
    updatedAt: 2,
    versionCount: 1,
    ...overrides,
  };
}

function makeRun(id: string, overrides: Partial<RunDTO> = {}): RunDTO {
  return {
    id,
    projectId: 'p1',
    runId: 'trace-1',
    kind: 'build',
    agent: 'alex',
    tool: null,
    status: 'succeeded',
    model: 'mock-1',
    promptVersion: PROMPT_VERSION,
    promptTokens: 100,
    completionTokens: 200,
    costEst: 0.01,
    durationMs: 1000,
    ttftMs: 100,
    errorCode: null,
    metaJson: JSON.stringify({ purpose: 'build', role: 'coder' }),
    createdAt: 1000,
    ...overrides,
  };
}

function makeVersion(id: string, number: number, kind: VersionMetaDTO['kind'], createdAt: number): VersionMetaDTO {
  return {
    id,
    projectId: 'p1',
    number,
    kind,
    summary: kind === 'heal' ? '自动修复：boom' : `v${number}`,
    model: 'mock-1',
    promptTokens: 0,
    completionTokens: 0,
    durationMs: 10,
    parentId: number > 1 ? `v${number - 1}-id` : null,
    createdAt,
  };
}

function makePlan(overrides: Partial<PlanDTO> = {}): PlanDTO {
  return {
    id: 'plan-1',
    projectId: 'p1',
    version: 1,
    status: 'approved',
    plan: { title: '极简待办', summary: 's', features: ['a'], interactions: [] },
    editedByUser: false,
    createdAt: 500,
    approvedAt: 600,
    expiresAt: 0,
    ...overrides,
  };
}

test('buildDebugTrace: 汇总摘要、span 排序、产物关联与非 LLM 步骤只读', () => {
  const runs = [
    makeRun('s3', {
      kind: 'validate',
      agent: 'alex',
      model: null,
      tool: 'html.validate',
      promptTokens: 0,
      completionTokens: 0,
      costEst: 0,
      durationMs: 5,
      createdAt: 2300,
    }),
    makeRun('s1', { kind: 'build', agent: 'alex', createdAt: 1000, durationMs: 1000 }),
    makeRun('s2', {
      kind: 'probe',
      agent: null,
      model: null,
      tool: 'runtime.probe',
      promptTokens: 0,
      completionTokens: 0,
      costEst: 0,
      createdAt: 2200,
      durationMs: 100,
    }),
  ];
  const versions = [makeVersion('v1-id', 1, 'initial', 2100)];
  const trace = buildDebugTrace({
    runId: 'trace-1',
    project: makeProject(),
    runs,
    versions,
    messages: [],
    plans: [makePlan()],
    versionHtml: {},
  });
  assert.equal(trace.found, true);
  assert.equal(trace.runId, 'trace-1');
  assert.deepEqual(
    trace.spans.map((s) => s.id),
    ['s1', 's2', 's3'],
  );
  assert.equal(trace.summary?.action, '批准 · 构建');
  assert.equal(trace.summary?.status, 'succeeded');
  assert.equal(trace.summary?.spanCount, 3);
  assert.equal(trace.summary?.promptTokens, 100);
  assert.equal(trace.summary?.completionTokens, 200);
  assert.equal(trace.summary?.startedAt, 1000);
  assert.equal(trace.summary?.endedAt, 2305);
  assert.equal(trace.summary?.durationMs, 1305);
  assert.deepEqual(trace.summary?.errorCodes, []);
  assert.equal(trace.promptVersionMismatch, false);

  const buildSpan = trace.spans.find((s) => s.id === 's1')!;
  assert.equal(buildSpan.replay?.reconstructed, true);
  assert.equal(buildSpan.replay?.input.agent, 'alex');
  assert.equal(buildSpan.replay?.input.prompt, '做一个极简待办清单');
  assert.equal(buildSpan.replay?.input.plan?.title, '极简待办');
  assert.equal(buildSpan.artifact?.label, 'v1 · v1');
  assert.equal(buildSpan.artifact?.versionId, 'v1-id');
  assert.equal(buildSpan.meta?.purpose, 'build');

  const probeSpan = trace.spans.find((s) => s.id === 's2')!;
  assert.equal(probeSpan.replay, null);
  assert.ok(probeSpan.replayBlockedReason?.includes('只读'));
  assert.equal(probeSpan.artifact, null);
  assert.equal(trace.spans.find((s) => s.id === 's3')?.replay, null);
});

test('buildDebugTrace: editor / healer 按时间点取基础版本 HTML 与消息，prompt_version 不一致标记', () => {
  const runs = [
    makeRun('edit-span', {
      kind: 'edit',
      agent: 'editor',
      promptVersion: 'v0.9.0',
      createdAt: 3000,
      durationMs: 800,
    }),
    makeRun('heal-span', {
      kind: 'heal',
      agent: 'healer',
      createdAt: 5000,
      durationMs: 900,
      metaJson: JSON.stringify({ step: 'heal', stepKind: 'retry' }),
    }),
    makeRun('retry-span', {
      kind: 'build',
      agent: 'alex',
      metaJson: JSON.stringify({ step: 'retry' }),
      createdAt: 1000,
    }),
  ];
  const versions = [
    makeVersion('v1-id', 1, 'initial', 900),
    makeVersion('v2-id', 2, 'edit', 3900),
    makeVersion('v3-id', 3, 'heal', 6000),
  ];
  const messages: MessageDTO[] = [
    {
      id: 'm1',
      projectId: 'p1',
      role: 'user',
      kind: 'prompt',
      content: '做一个极简待办清单',
      versionId: null,
      createdAt: 100,
    },
    {
      id: 'm2',
      projectId: 'p1',
      role: 'user',
      kind: 'edit',
      content: '把主题换成暗色',
      versionId: null,
      createdAt: 2500,
    },
    {
      id: 'm3',
      projectId: 'p1',
      role: 'user',
      kind: 'heal',
      content: '运行时错误：TypeError boom',
      versionId: null,
      createdAt: 4500,
    },
  ];
  const trace = buildDebugTrace({
    runId: 'trace-1',
    project: makeProject(),
    runs,
    versions,
    messages,
    plans: [makePlan()],
    versionHtml: { 'v1-id': '<html>base v1</html>', 'v2-id': '<html>base v2</html>' },
    currentPromptVersion: PROMPT_VERSION,
  });

  const editSpan = trace.spans.find((s) => s.id === 'edit-span')!;
  assert.equal(editSpan.replay?.input.agent, 'editor');
  assert.equal(editSpan.replay?.input.currentHtml, '<html>base v1</html>');
  assert.equal(editSpan.replay?.input.instruction, '把主题换成暗色');
  assert.equal(editSpan.replay?.promptVersionMismatch, true);
  assert.equal(editSpan.artifact?.versionId, 'v2-id');

  const healSpan = trace.spans.find((s) => s.id === 'heal-span')!;
  assert.equal(healSpan.replay?.input.agent, 'healer');
  assert.equal(healSpan.replay?.input.currentHtml, '<html>base v2</html>');
  assert.equal(healSpan.replay?.input.errorMessage, 'TypeError boom');
  assert.equal(healSpan.replay?.promptVersionMismatch, false);
  assert.equal(healSpan.artifact?.versionId, 'v3-id');

  assert.equal(trace.promptVersionMismatch, true);
  assert.equal(trace.summary?.action, '迭代修改');
  assert.equal(trace.summary?.retryCount, 1);
  assert.equal(trace.summary?.healCount, 1);
});

test('buildDebugTrace: 缺基础版本 HTML / 消息时标记不可重放；失败状态与错误码汇总', () => {
  const runs = [
    makeRun('s1', { kind: 'edit', agent: 'editor', createdAt: 1000 }),
    makeRun('s2', {
      kind: 'validate',
      agent: 'editor',
      model: null,
      tool: 'html.validate',
      status: 'failed',
      errorCode: 'VALIDATION_FAILED',
      createdAt: 2000,
    }),
  ];
  const trace = buildDebugTrace({
    runId: 'trace-x',
    project: makeProject(),
    runs,
    versions: [makeVersion('v1-id', 1, 'initial', 500)],
    messages: [],
    plans: [],
    versionHtml: {},
  });
  assert.equal(trace.summary?.status, 'failed');
  assert.deepEqual(trace.summary?.errorCodes, ['VALIDATION_FAILED']);
  const editSpan = trace.spans.find((s) => s.id === 's1')!;
  assert.equal(editSpan.replay, null);
  assert.ok(editSpan.replayBlockedReason?.includes('HTML'));
  assert.equal(editSpan.metaParseError, false);

  const badMeta = buildDebugTrace({
    runId: 'trace-y',
    project: null,
    runs: [makeRun('x', { metaJson: '{not json' })],
    versions: [],
    messages: [],
    plans: [],
  });
  assert.equal(badMeta.spans[0]?.metaParseError, true);
  assert.equal(badMeta.project, null);
  assert.equal(badMeta.summary?.action, '批准 · 构建');

  const recovered = buildDebugTrace({
    runId: 'trace-z',
    project: makeProject(),
    runs: [
      makeRun('p1', {
        kind: 'probe',
        model: null,
        agent: null,
        tool: 'runtime.probe',
        status: 'failed',
        promptTokens: 0,
        completionTokens: 0,
        costEst: 0,
        createdAt: 100,
        durationMs: 10,
      }),
      makeRun('p2', {
        kind: 'probe',
        model: null,
        agent: null,
        tool: 'runtime.probe',
        status: 'succeeded',
        promptTokens: 0,
        completionTokens: 0,
        costEst: 0,
        createdAt: 200,
        durationMs: 10,
      }),
    ],
    versions: [],
    messages: [],
    plans: [],
  });
  assert.equal(recovered.summary?.status, 'succeeded');

  const empty = buildDebugTrace({ runId: 'none', project: null, runs: [], versions: [], messages: [], plans: [] });
  assert.equal(empty.found, false);
  assert.equal(empty.summary, null);
});

test('summarizeProjectTraces: 按 runId 聚合成运行链路（时间倒序 / calls / kinds / 动作标签 / limit）', () => {
  const runs: RunDTO[] = [
    makeRun('r1', { runId: 'run-a', kind: 'triage', agent: 'mike', createdAt: 100 }),
    makeRun('r2', { runId: 'run-a', kind: 'plan', agent: 'emma', createdAt: 200 }),
    makeRun('r3', { runId: 'run-b', kind: 'build', createdAt: 300 }),
    makeRun('r4', { runId: 'run-b', kind: 'probe', tool: 'runtime.probe', agent: null, model: null, createdAt: 400 }),
    makeRun('r5', { runId: 'run-c', kind: 'edit', agent: 'editor', createdAt: 500 }),
    makeRun('r6', { runId: 'run-d', kind: 'probe', tool: 'runtime.probe', agent: null, model: null, createdAt: 600 }),
  ];
  const traces = summarizeProjectTraces(runs);
  assert.deepEqual(
    traces.map((t) => t.runId),
    ['run-d', 'run-c', 'run-b', 'run-a'],
  );
  const buildTrace = traces.find((t) => t.runId === 'run-b')!;
  assert.equal(buildTrace.startedAt, 300);
  assert.equal(buildTrace.endedAt, 400);
  assert.equal(buildTrace.calls, 2);
  assert.deepEqual(buildTrace.kinds, ['build', 'probe']);
  assert.equal(traces.find((t) => t.runId === 'run-a')!.calls, 2);
  assert.equal(summarizeProjectTraces(runs, 2).length, 2);
  assert.deepEqual(summarizeProjectTraces([]), []);

  assert.equal(traceActionLabel(['triage', 'plan', 'build']), '创建 / 规划');
  assert.equal(traceActionLabel(['build', 'probe']), '构建');
  assert.equal(traceActionLabel(['edit', 'probe']), '对话迭代');
  assert.equal(traceActionLabel(['heal', 'probe']), '修复');
  assert.equal(traceActionLabel(['plan']), '规划 / 重规划');
  assert.equal(traceActionLabel(['probe']), '探测 / 校验');
  assert.equal(TRACE_KIND_LABELS.validate, '校验');
});
