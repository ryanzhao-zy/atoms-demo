'use client';

import { useEffect, useState } from 'react';
import type { PlanDTO } from '@/lib/types';
import { draftFromPlan, isPlanDraftDirty, normalizePlanDraft, type PlanDraft } from '@/lib/view/planCard';

const EMPTY: PlanDraft = { title: '', summary: '', features: '', interactions: '' };

/** 计划审批卡草稿：随最新计划初始化；dirty 与归一化复用纯函数 */
export function usePlanEditor(plan: PlanDTO | null) {
  const [draft, setDraft] = useState<PlanDraft>(() => (plan ? draftFromPlan(plan.plan) : EMPTY));

  useEffect(() => {
    setDraft(plan ? draftFromPlan(plan.plan) : EMPTY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.id]);

  const dirty = Boolean(plan && isPlanDraftDirty(draft, plan.plan));

  const update = (patch: Partial<PlanDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const reset = () => {
    setDraft(plan ? draftFromPlan(plan.plan) : EMPTY);
  };

  return {
    draft,
    dirty,
    update,
    reset,
    normalize: () => normalizePlanDraft(draft),
  };
}
