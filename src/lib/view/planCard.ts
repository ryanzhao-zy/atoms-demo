import type { Plan, PlanDTO, ProjectStatus } from '../types.ts';

/** 计划审批卡的草稿模型（表单字段为「一行一条」文本） */
export interface PlanDraft {
  title: string;
  summary: string;
  features: string;
  interactions: string;
}

export function draftFromPlan(plan: Plan): PlanDraft {
  return {
    title: plan.title ?? '',
    summary: plan.summary ?? '',
    features: (plan.features ?? []).join('\n'),
    interactions: (plan.interactions ?? []).join('\n'),
  };
}

export function normalizePlanDraft(draft: PlanDraft): Plan {
  return {
    title: (draft.title ?? '').trim() || '未命名应用',
    summary: (draft.summary ?? '').trim(),
    features: (draft.features ?? '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    interactions: (draft.interactions ?? '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

/** 草稿是否与当前计划有差异（原样比较，避免用户输入被过早 trim 掉） */
export function isPlanDraftDirty(draft: PlanDraft, plan: Plan | null | undefined): boolean {
  if (!plan) return false;
  const base = draftFromPlan(plan);
  return (
    draft.title !== base.title ||
    draft.summary !== base.summary ||
    draft.features !== base.features ||
    draft.interactions !== base.interactions
  );
}

/** 主按钮文案：跟随现有 E2E 契约（有改动时变「保存修改并生成」） */
export function planApproveLabel(dirty: boolean): string {
  return dirty ? '保存修改并生成' : '批准并生成';
}

export type PlanCardStatus = 'editing' | 'approved' | 'edited' | 'expired' | 'superseded' | 'draft';

export function planCardStatus(plan: PlanDTO | null, projectStatus: ProjectStatus): PlanCardStatus {
  if (!plan) return 'draft';
  if (plan.status === 'draft') return projectStatus === 'awaiting_approval' ? 'editing' : 'draft';
  return plan.status;
}

/** 审批卡是否处于可编辑态：只在等待用户确认的草案上可编辑 */
export function isPlanEditable(plan: PlanDTO | null, projectStatus: ProjectStatus): boolean {
  return Boolean(plan && plan.status === 'draft' && projectStatus === 'awaiting_approval');
}

/** 计划卡状态徽标文案（测试文本契约：「待你确认」保留在卡片头部/状态里） */
export function planStatusLabel(status: PlanCardStatus): string {
  switch (status) {
    case 'editing':
      return '待你确认';
    case 'approved':
      return '已批准';
    case 'edited':
      return '已编辑并批准';
    case 'expired':
      return '已过期';
    case 'superseded':
      return '已替代';
    default:
      return '草案';
  }
}

// ─── 功能行增删（P1）：草稿里的 features 仍以「一行一条」文本存储 ─────────────────

export function planFeatureRows(text: string): string[] {
  return (text ?? '').split('\n');
}

export function setPlanFeatureRow(text: string, index: number, value: string): string {
  const rows = planFeatureRows(text);
  if (index < 0 || index >= rows.length) return text;
  rows[index] = value;
  return rows.join('\n');
}

export function addPlanFeatureRow(text: string): string {
  return `${text ?? ''}\n`;
}

export function removePlanFeatureRow(text: string, index: number): string {
  const rows = planFeatureRows(text);
  if (index < 0 || index >= rows.length) return text;
  rows.splice(index, 1);
  return rows.join('\n');
}
