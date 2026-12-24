import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getOwner } from '@/lib/owner';
import { getClientIp } from '@/lib/owner';
import { checkRateLimit } from '@/lib/rate-limit';
import { sseResponse } from '@/lib/sse';
import { jsonError } from '@/lib/errors';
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
import { decideRetry } from '@/lib/agents/retry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

/**
 * 失败重试：用户在 error 项目上主动重新发起（客户端不自动重发，见 ADR-002 §3.7）。
 * - 默认（action 缺省）：最新计划 approved / edited → error → building，按原计划重放 build 任务；
 *   否则（规划失败 / 计划过期）→ error → planning，重新走审批门（review 模式）。
 * - action=replan：始终 → error → planning 并走 replan 任务（用户想换个方案）。
 * 准入顺序与 /plan 一致：幂等重放 → 限流 → 状态 → 积分冻结 → 幂等占位 → CAS；每日配额不重复扣减
 * （error 收口时已退回，重试成功视为消耗原有一次额度）。
 */
export async function POST(request: NextRequest, ctx: Ctx) {
  let traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  let body: { action?: unknown };
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const forcedReplan = body.action === 'replan';
  if ('action' in body && body.action !== undefined && body.action !== 'replan') {
    return jsonError('INVALID_ARGUMENT', 'action 仅支持缺省或 "replan"', { traceId });
  }

  const store = getStore();
  const project = await store.getProject(id);
  const owner = getOwner(request);
  if (!project || !owner || project.owner !== owner) return jsonError('NOT_FOUND', '项目不存在', { traceId });

  const idemKey = idempotencyKeyFrom(request);
  const requestHash = hashRequest({ action: forcedReplan ? 'retry:replan' : 'retry:auto' });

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
  if (project.status !== 'error') {
    return jsonError('STATE_CONFLICT', `当前状态不可重试（status=${project.status}）`, { traceId });
  }
  const decision = forcedReplan ? { kind: 'replan' as const } : decideRetry(await store.getLatestPlan(id));

  const runId = crypto.randomUUID();
  const holdKind = decision.kind;

  // 3) 积分冻结（余额不足 402，不允许使用 agent）
  const credit = await holdCredits(store, owner, runId, holdKind, holdKind === 'planning' ? { fast: false } : {});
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

  // 4) 原子占位幂等键（CAS 之前）；CAS 失败则回滚占位与积分
  let idemReserved = false;
  if (idemKey) {
    const reserved = await reserveIdempotent(store, {
      owner,
      key: idemKey,
      endpoint: 'POST /api/projects/:id/retry',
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

  const moved = await store
    .casUpdateProject(
      id,
      { status: 'error', activeRunId: null },
      decision.kind === 'build'
        ? { status: 'building', activeRunId: runId }
        : { status: 'planning', activeRunId: runId },
    )
    .catch(() => false);
  if (!moved) {
    await releaseReservation();
    await refundCredit();
    return jsonError('STATE_CONFLICT', '状态冲突：项目状态已变化', { traceId });
  }
  traceId = runId;
  await recordTokenAction(store, { action: decision.kind, owner });

  const { stream } = await enqueueAndStream({
    store,
    projectId: id,
    runId,
    kind: decision.kind,
    payload:
      decision.kind === 'build'
        ? { prompt: project.initialPrompt, plan: decision.plan, planId: decision.planId }
        : decision.kind === 'replan'
          ? { prompt: project.initialPrompt }
          : { prompt: project.initialPrompt, mode: 'review', skipPromptMessage: true },
    signal: request.signal,
  });
  return sseResponse(stream);
}
