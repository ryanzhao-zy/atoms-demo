import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addPlanFeatureRow,
  draftFromPlan,
  planFeatureRows,
  removePlanFeatureRow,
  setPlanFeatureRow,
  isPlanDraftDirty,
  isPlanEditable,
  normalizePlanDraft,
  planApproveLabel,
  planCardStatus,
  planStatusLabel,
} from './planCard.ts';
import type { Plan, PlanDTO } from '../types.ts';

const PLAN: Plan = {
  title: '极简待办清单',
  summary: '一个开箱即用的小工具',
  features: ['快速新增与删除条目', '按状态筛选'],
  interactions: ['回车快速添加'],
  blueprint: { pages: [{ name: '主页', purpose: '列表' }], dataModel: [], interactions: [], techNotes: [] },
};

function makePlanDto(overrides: Partial<PlanDTO> = {}): PlanDTO {
  return {
    id: 'plan-1',
    projectId: 'p1',
    version: 1,
    status: 'draft',
    plan: PLAN,
    editedByUser: false,
    createdAt: 1,
    approvedAt: null,
    expiresAt: 0,
    ...overrides,
  };
}

test('planCard: 草稿 ↔ 计划往返；归一化去空行 / 空标题兜底', () => {
  const draft = draftFromPlan(PLAN);
  assert.equal(draft.title, '极简待办清单');
  assert.equal(draft.features, '快速新增与删除条目\n按状态筛选');
  assert.equal(draft.interactions, '回车快速添加');

  const normalized = normalizePlanDraft({
    title: '  极简待办 Pro  ',
    summary: ' 简介 ',
    features: '  a \n\n b \n',
    interactions: '',
  });
  assert.equal(normalized.title, '极简待办 Pro');
  assert.equal(normalized.summary, '简介');
  assert.deepEqual(normalized.features, ['a', 'b']);
  assert.deepEqual(normalized.interactions, []);
  assert.equal(normalizePlanDraft({ title: '   ', summary: '', features: '', interactions: '' }).title, '未命名应用');
});

test('planCard: dirtiness 与按钮文案（保 E2E 契约）', () => {
  const draft = draftFromPlan(PLAN);
  assert.equal(isPlanDraftDirty(draft, PLAN), false);
  assert.equal(planApproveLabel(false), '批准并生成');
  assert.equal(planApproveLabel(true), '保存修改并生成');

  assert.equal(isPlanDraftDirty({ ...draft, title: '极简待办 Pro' }, PLAN), true);
  assert.equal(isPlanDraftDirty({ ...draft, features: `${draft.features}\n新功能` }, PLAN), true);
  assert.equal(isPlanDraftDirty({ ...draft, summary: draft.summary }, PLAN), false);
  assert.equal(isPlanDraftDirty(draft, null), false);
});

test('planCard: 状态推导与可编辑态', () => {
  const draft = makePlanDto();
  assert.equal(planCardStatus(draft, 'awaiting_approval'), 'editing');
  assert.equal(isPlanEditable(draft, 'awaiting_approval'), true);
  assert.equal(planCardStatus(draft, 'building'), 'draft');
  assert.equal(isPlanEditable(draft, 'building'), false);
  assert.equal(planCardStatus(null, 'ready'), 'draft');

  const approved = makePlanDto({ status: 'approved' });
  assert.equal(planCardStatus(approved, 'building'), 'approved');
  assert.equal(isPlanEditable(approved, 'awaiting_approval'), false);
  assert.equal(planCardStatus(makePlanDto({ status: 'edited' }), 'ready'), 'edited');
  assert.equal(planCardStatus(makePlanDto({ status: 'expired' }), 'awaiting_approval'), 'expired');
  assert.equal(planCardStatus(makePlanDto({ status: 'superseded' }), 'planning'), 'superseded');

  assert.equal(planStatusLabel('editing'), '待你确认');
  assert.equal(planStatusLabel('approved'), '已批准');
  assert.equal(planStatusLabel('edited'), '已编辑并批准');
  assert.equal(planStatusLabel('expired'), '已过期');
  assert.equal(planStatusLabel('superseded'), '已替代');
  assert.equal(planStatusLabel('draft'), '草案');
});

test('planCard: 功能行增删 / 修改（保留一行一条存储约定）', () => {
  assert.deepEqual(planFeatureRows('a\nb'), ['a', 'b']);
  assert.deepEqual(planFeatureRows(''), ['']);
  assert.equal(setPlanFeatureRow('a\nb', 1, 'B'), 'a\nB');
  assert.equal(setPlanFeatureRow('a', 5, 'x'), 'a');
  assert.equal(addPlanFeatureRow('a\nb'), 'a\nb\n');
  assert.equal(addPlanFeatureRow(''), '\n');
  assert.equal(removePlanFeatureRow('a\nb\nc', 1), 'a\nc');
  assert.equal(removePlanFeatureRow('a', 0), '');
  assert.equal(removePlanFeatureRow('a', 9), 'a');
  // 归一化时空行会被清掉
  assert.deepEqual(normalizePlanDraft({ title: 'T', summary: '', features: 'a\n\n b ', interactions: '' }).features, [
    'a',
    'b',
  ]);
});
