import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  currentStageStep,
  deriveLaunchSteps,
  deriveStageSteps,
  isStageFailed,
  isStageSettled,
  type StageRailInput,
} from './stageRail.ts';
import type { TriageResult } from '../types.ts';

const TRIAGE_SIMPLE: TriageResult = {
  complexity: 'standard',
  roles: [
    { id: 'emma', reason: '规格' },
    { id: 'alex', reason: '构建' },
  ],
  skipped: [{ id: 'bob', reason: '简单' }],
  summary: 'Emma 规划、Alex 构建',
};

const TRIAGE_COMPLEX: TriageResult = {
  ...TRIAGE_SIMPLE,
  complexity: 'complex',
  roles: [
    { id: 'emma', reason: '规格' },
    { id: 'bob', reason: '蓝图' },
    { id: 'alex', reason: '构建' },
  ],
  skipped: [],
};

function input(overrides: Partial<StageRailInput>): StageRailInput {
  return { status: 'awaiting_approval', flow: 'create', mode: 'review', ...overrides };
}

test('StageRail: review 等待审批 → 只有 approve 进行中；复杂需求含 Bob 蓝图', () => {
  const simple = deriveStageSteps(input({ status: 'awaiting_approval' }));
  assert.deepEqual(
    simple.map((s) => s.id),
    ['understand', 'plan', 'approve', 'build', 'validate', 'probe', 'ready'],
  );
  assert.equal(simple.find((s) => s.id === 'approve')?.status, 'running');
  assert.equal(simple.find((s) => s.id === 'approve')?.activity, '等你拍板（可编辑）');
  assert.equal(currentStageStep(simple)?.id, 'approve');
  assert.equal(isStageSettled(simple), false);

  const complex = deriveStageSteps(input({ status: 'planning', triage: TRIAGE_COMPLEX }));
  assert.deepEqual(
    complex.map((s) => s.id),
    ['understand', 'plan', 'blueprint', 'approve', 'build', 'validate', 'probe', 'ready'],
  );
  assert.equal(complex.find((s) => s.id === 'plan')?.status, 'running');
});

test('StageRail: 构建 / 校验 / 自检 / 自愈各阶段状态与活动文案', () => {
  const building = deriveStageSteps(input({ status: 'building', flow: 'edit', mode: 'review' }));
  assert.deepEqual(
    building.map((s) => s.id),
    ['build', 'validate', 'probe', 'ready'],
  );
  assert.equal(currentStageStep(building)?.activity, 'Alex 正在按你的要求修改…');

  const verifying = deriveStageSteps(
    input({ status: 'verifying', flow: 'create', mode: 'fast', verifyStatic: 'ok', healStarted: true, healOk: true }),
  );
  assert.equal(verifying.find((s) => s.id === 'heal')?.status, 'done');
  assert.equal(verifying.find((s) => s.id === 'probe')?.status, 'running');
  assert.ok(verifying.find((s) => s.id === 'probe')?.activity?.includes('重新自检'));

  const healing = deriveStageSteps(
    input({ status: 'healing', flow: 'create', mode: 'fast', verifyProbe: 'failed', healStarted: true }),
  );
  assert.equal(healing.find((s) => s.id === 'probe')?.status, 'failed');
  assert.equal(healing.find((s) => s.id === 'heal')?.status, 'running');
  assert.equal(currentStageStep(healing)?.id, 'heal');
});

test('StageRail: ready / error 收口与失败步骤定位', () => {
  const ready = deriveStageSteps(input({ status: 'ready', mode: 'fast' }));
  assert.equal(isStageSettled(ready), true);
  assert.equal(isStageFailed(ready), false);

  const readyBlocked = deriveStageSteps(
    input({ status: 'ready', mode: 'fast', healStarted: true, healOk: false, verifyProbe: 'failed' }),
  );
  assert.equal(readyBlocked.find((s) => s.id === 'heal')?.status, 'failed');
  assert.equal(isStageSettled(readyBlocked), false);

  const buildError = deriveStageSteps(input({ status: 'error', flow: 'edit', hasPlan: true }));
  assert.equal(buildError.find((s) => s.id === 'build')?.status, 'failed');
  assert.equal(buildError.find((s) => s.id === 'validate')?.status, 'pending');

  const validateError = deriveStageSteps(
    input({ status: 'error', flow: 'edit', hasPlan: true, verifyStatic: 'failed' }),
  );
  assert.equal(validateError.find((s) => s.id === 'validate')?.status, 'failed');
  assert.equal(validateError.find((s) => s.id === 'build')?.status, 'done');

  const planError = deriveStageSteps(input({ status: 'error', flow: 'create', hasPlan: false }));
  assert.equal(planError.find((s) => s.id === 'plan')?.status, 'failed');
});

test('deriveLaunchSteps: 首页轨道随分诊 / stage / plan 更新，review 多一个审批节点', () => {
  const init = deriveLaunchSteps({ mode: 'review', triage: null, stages: [], hasPlan: false });
  assert.deepEqual(
    init.map((s) => s.id),
    ['mike', 'role-emma', 'approve', 'build', 'verify'],
  );
  assert.equal(init[0]?.status, 'running');
  assert.equal(init[1]?.status, 'pending');
  assert.equal(init[2]?.status, 'pending');

  const triaged = deriveLaunchSteps({ mode: 'review', triage: TRIAGE_SIMPLE, stages: [], hasPlan: false });
  assert.equal(triaged[0]?.status, 'done');
  assert.equal(triaged[1]?.status, 'running');

  const planned = deriveLaunchSteps({
    mode: 'review',
    triage: TRIAGE_SIMPLE,
    stages: [
      { agent: 'mike', label: '分诊', status: 'done' },
      { agent: 'emma', label: '规划', status: 'done' },
    ],
    hasPlan: true,
  });
  assert.equal(planned[1]?.status, 'done');
  assert.equal(planned[2]?.status, 'running');

  const fastBuild = deriveLaunchSteps({
    mode: 'fast',
    triage: TRIAGE_COMPLEX,
    stages: [{ agent: 'alex', label: '构建', status: 'run' }],
    hasPlan: true,
  });
  assert.deepEqual(
    fastBuild.map((s) => s.id),
    ['mike', 'role-emma', 'role-bob', 'build', 'verify'],
  );
  assert.equal(fastBuild.find((s) => s.id === 'build')?.status, 'running');
});
