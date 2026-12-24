import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideRetry } from './retry.ts';
import type { Plan, PlanDTO, PlanStatus } from '../types.ts';

const PLAN: Plan = {
  title: '2048 小游戏',
  summary: '方向键合成到 2048',
  features: ['四向移动与合并', '分数统计'],
  interactions: ['方向键操作'],
};

function planDto(status: PlanStatus, plan: Plan = PLAN): PlanDTO {
  return {
    id: `plan-${status}`,
    projectId: 'p1',
    version: 1,
    status,
    plan,
    editedByUser: status === 'edited',
    createdAt: 0,
    approvedAt: status === 'approved' || status === 'edited' ? 1 : null,
    expiresAt: Date.now() + 60_000,
  };
}

test('decideRetry: approved / edited 计划 → 复用计划重新构建', () => {
  for (const status of ['approved', 'edited'] as const) {
    const d = decideRetry(planDto(status));
    assert.equal(d.kind, 'build');
    if (d.kind === 'build') {
      assert.equal(d.planId, `plan-${status}`);
      assert.equal(d.plan.title, '2048 小游戏');
    }
  }
});

test('decideRetry: draft / expired / superseded / 缺计划 → 回到 planning', () => {
  for (const status of ['draft', 'expired', 'superseded'] as const) {
    assert.equal(decideRetry(planDto(status)).kind, 'planning', status);
  }
  assert.equal(decideRetry(null).kind, 'planning');
  assert.equal(decideRetry(undefined).kind, 'planning');
});

test('decideRetry: 已批准但计划内容为空 → 保守回到 planning', () => {
  const empty = planDto('approved', { title: '  ', summary: '', features: [] });
  assert.equal(decideRetry(empty).kind, 'planning');
});
