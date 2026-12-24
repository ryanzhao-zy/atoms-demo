// 失败重试（POST /api/projects/:id/retry）的收口决策——纯函数，服务端路由与工作台 UI 共用。
import type { Plan, PlanDTO } from '../types.ts';

export type RetryDecision =
  /** 已有被批准的计划（构建阶段失败）→ 复用该计划直接重新构建 */
  | { kind: 'build'; planId: string; plan: Plan }
  /** 没有可用计划（规划 / 审批阶段失败、计划过期）→ 回到 planning 重新规划 */
  | { kind: 'planning' }
  /** 用户在重试时显式要求换个方案 → 走 replan（重新规划并停在审批门） */
  | { kind: 'replan' };

function isUsablePlan(plan: Plan | undefined | null): plan is Plan {
  return Boolean(
    plan &&
    typeof plan === 'object' &&
    (String(plan.title ?? '').trim() || String(plan.summary ?? '').trim() || (plan.features?.length ?? 0) > 0),
  );
}

/**
 * `error` 状态下重试要执行的下一步：
 * - 最新计划为 approved / edited 且内容可用 → build（不再要求用户重复过审批门）；
 * - draft / expired / superseded / 缺计划 → planning（重新走 Mike → Emma → 审批门）。
 */
export function decideRetry(latestPlan: PlanDTO | null | undefined): RetryDecision {
  if (
    latestPlan &&
    (latestPlan.status === 'approved' || latestPlan.status === 'edited') &&
    isUsablePlan(latestPlan.plan)
  ) {
    return { kind: 'build', planId: latestPlan.id, plan: latestPlan.plan };
  }
  return { kind: 'planning' };
}
