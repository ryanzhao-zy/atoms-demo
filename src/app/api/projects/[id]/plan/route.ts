import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getOwner } from '@/lib/owner';
import { checkRateLimit } from '@/lib/rate-limit';
import { getClientIp } from '@/lib/owner';
import { sseResponse } from '@/lib/sse';
import { errorResponseFrom, jsonError } from '@/lib/errors';
import {
  hashRequest,
  idempotencyKeyFrom,
  lookupIdempotent,
  releaseIdempotent,
  reserveIdempotent,
} from '@/lib/idempotency';
import { enqueueAndStream } from '@/lib/jobs';
import { holdCredits, refundRunCredits } from '@/lib/billing';
import { recordTokenAction } from '@/lib/analytics';
import { validatePlanInput } from '@/lib/contracts/validate';
import type { Plan } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

/**
 * 计划审批门：approve | edit | replan
 * 仅 awaiting_approval 状态可调用；缺省（无 Idempotency-Key）不做重放。
 */
export async function POST(request: NextRequest, ctx: Ctx) {
  let traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  let body: { action?: unknown; plan?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('INVALID_ARGUMENT', '请求格式错误', { traceId });
  }
  const action = body.action;
  if (action !== 'approve' && action !== 'edit' && action !== 'replan') {
    return jsonError('INVALID_ARGUMENT', 'action 必须为 approve | edit | replan', { traceId });
  }
  let editedPlan: Plan | null = null;
  if (action === 'edit') {
    editedPlan = validatePlanInput(body.plan);
    if (!editedPlan) return jsonError('INVALID_ARGUMENT', '编辑后的计划无效（至少需要标题或摘要）', { traceId });
  }

  const store = getStore();
  const project = await store.getProject(id);
  const owner = getOwner(request);
  if (!project || !owner || project.owner !== owner) return jsonError('NOT_FOUND', '项目不存在', { traceId });

  const idemKey = idempotencyKeyFrom(request);
  const requestHash = hashRequest({ action, plan: editedPlan ?? null });

  // 1) 只读检查已有幂等记录：重放 / 冲突在限流与状态校验之前短路，不产生副作用
  if (idemKey) {
    const found = await lookupIdempotent(store, { owner, key: idemKey, requestHash });
    if (found.kind === 'replay') return found.response;
    if (found.kind === 'conflict')
      return jsonError('IDEMPOTENCY_CONFLICT', '相同的 Idempotency-Key 被用于不同的请求体', { traceId });
  }

  // 2) 准入与状态检查：任何失败都不占用幂等键
  const rl = await checkRateLimit(store, getClientIp(request));
  if (!rl.ok) {
    return jsonError('RATE_LIMITED', rl.message, { traceId, headers: { 'Retry-After': String(rl.retryAfterSec) } });
  }

  if (project.status !== 'awaiting_approval') {
    return jsonError('STATE_CONFLICT', `当前状态不可审批（status=${project.status}）`, { traceId });
  }
  const latest = await store.getLatestPlan(id);
  if (!latest || latest.status !== 'draft') {
    return jsonError('STATE_CONFLICT', '没有待审批的计划', { traceId });
  }
  if (latest.expiresAt <= Date.now()) {
    await store.updatePlan(latest.id, { status: 'expired' }).catch(() => {});
    const moved = await store
      .casUpdateProject(id, { status: 'awaiting_approval', activeRunId: null }, { status: 'error', activeRunId: null })
      .catch(() => false);
    if (moved) await store.refundQuota(project.owner).catch(() => {});
    return jsonError('CONFIRM_EXPIRED', '计划已过期，请重新发起', { traceId });
  }

  const runId = crypto.randomUUID();
  const holdKind = action === 'replan' ? 'replan' : 'build';

  // 3) 积分冻结（余额不足 402，不允许使用 agent；CAS/占位失败则退回）
  const credit = await holdCredits(store, owner, runId, holdKind);
  if (!credit.ok) {
    return jsonError(
      'INSUFFICIENT_CREDITS',
      `积分不足：本次需要冻结 ${credit.needed ?? credit.hold} 积分，当前余额 ${credit.balance}。请先到「充值」页输入充值码充值后再试。`,
      { traceId },
    );
  }
  let creditHeld = true;
  const refundCredit = async () => {
    if (!creditHeld) return;
    creditHeld = false;
    await refundRunCredits(store, owner, runId, 'admission_failed').catch(() => {});
  };

  // 4) 原子占位幂等键（CAS 之前：并发同键只有一个请求能继续）；CAS 失败则回滚占位与积分
  let idemReserved = false;
  if (idemKey) {
    const reserved = await reserveIdempotent(store, {
      owner,
      key: idemKey,
      endpoint: 'POST /api/projects/:id/plan',
      requestHash,
      resourceId: project.id,
      responseBody: JSON.stringify({ projectId: project.id, slug: project.slug, replayed: true }),
    });
    if (reserved.kind === 'replay') {
      await refundCredit();
      return reserved.response;
    }
    if (reserved.kind === 'conflict') {
      await refundCredit();
      return jsonError('IDEMPOTENCY_CONFLICT', '相同的 Idempotency-Key 被用于不同的请求体', { traceId });
    }
    idemReserved = true;
  }
  const releaseReservation = async () => {
    if (idemReserved && idemKey) await releaseIdempotent(store, owner, idemKey);
  };

  if (action === 'replan') {
    const moved = await store.casUpdateProject(
      id,
      { status: 'awaiting_approval', activeRunId: null },
      { status: 'planning', activeRunId: runId },
    );
    if (!moved) {
      await releaseReservation();
      await refundCredit();
      return jsonError('STATE_CONFLICT', '状态冲突：项目状态已变化', { traceId });
    }
    traceId = runId;
    await recordTokenAction(store, { action: 'replan', owner });
    const { stream } = await enqueueAndStream({
      store,
      projectId: id,
      runId,
      kind: 'replan',
      payload: { prompt: project.initialPrompt },
      signal: request.signal,
    });
    return sseResponse(stream);
  }

  // approve / edit
  const plan: Plan = action === 'edit' && editedPlan ? editedPlan : latest.plan;
  const edited = action === 'edit';
  const moved = await store.casUpdateProject(
    id,
    { status: 'awaiting_approval', activeRunId: null },
    { status: 'building', activeRunId: runId, title: plan.title || project.title },
  );
  if (!moved) {
    await releaseReservation();
    await refundCredit();
    return jsonError('STATE_CONFLICT', '状态冲突：项目状态已变化', { traceId });
  }
  traceId = runId;

  try {
    if (edited) {
      await store.updatePlan(latest.id, { status: 'edited', plan, editedByUser: true, approvedAt: Date.now() });
    } else {
      await store.updatePlan(latest.id, { status: 'approved', approvedAt: Date.now() });
    }
  } catch (err) {
    await releaseReservation();
    await refundCredit();
    return errorResponseFrom(err, traceId);
  }

  await recordTokenAction(store, { action: 'build', owner });
  const { stream } = await enqueueAndStream({
    store,
    projectId: id,
    runId,
    kind: 'build',
    payload: { prompt: project.initialPrompt, plan, planId: latest.id },
    preEvents: [{ type: 'plan_approved', planId: latest.id, edited, auto: false }],
    signal: request.signal,
  });
  return sseResponse(stream);
}
