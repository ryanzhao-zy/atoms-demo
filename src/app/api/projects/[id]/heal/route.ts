import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getClientIp, getOwner } from '@/lib/owner';
import { checkRateLimit } from '@/lib/rate-limit';
import { sseResponse } from '@/lib/sse';
import { jsonError } from '@/lib/errors';
import { enqueueAndStream } from '@/lib/jobs';
import { holdCredits, refundRunCredits } from '@/lib/billing';
import { recordTokenAction } from '@/lib/analytics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

/** 手动修复：用户在「自检未通过」后主动触发 Healer（每版本 ≤1 次熔断；自动自愈走 /probe） */
export async function POST(request: NextRequest, ctx: Ctx) {
  let traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  let body: { message?: unknown; stack?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('INVALID_ARGUMENT', '请求格式错误', { traceId });
  }
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1000) : '';
  const stack = typeof body.stack === 'string' ? body.stack.slice(0, 3000) : undefined;
  if (!message) return jsonError('INVALID_ARGUMENT', '缺少错误信息', { traceId });

  const store = getStore();
  const project = await store.getProject(id);
  const owner = getOwner(request);
  if (!project || !owner || project.owner !== owner) return jsonError('NOT_FOUND', '项目不存在', { traceId });
  if (project.status !== 'ready' || !project.currentVersionId) {
    return jsonError('STATE_CONFLICT', `当前状态不可修复（status=${project.status}）`, { traceId });
  }
  const current = await store.getVersion(project.currentVersionId);
  if (!current) return jsonError('STATE_CONFLICT', '当前版本不存在', { traceId });
  if (current.kind === 'heal' || (await store.hasHealChild(current.id))) {
    return jsonError('HEAL_BUDGET_EXHAUSTED', '该版本已自动修复过一次，不再重复尝试', { traceId });
  }

  const rl = await checkRateLimit(store, getClientIp(request));
  if (!rl.ok) {
    return jsonError('RATE_LIMITED', rl.message, { traceId, headers: { 'Retry-After': String(rl.retryAfterSec) } });
  }

  const runId = crypto.randomUUID();
  const credit = await holdCredits(store, owner, runId, 'heal');
  if (!credit.ok) {
    return jsonError(
      'INSUFFICIENT_CREDITS',
      `积分不足：本次需要冻结 ${credit.needed ?? credit.hold} 积分，当前余额 ${credit.balance}。请先到「充值」页输入充值码充值后再试。`,
      { traceId },
    );
  }
  const moved = await store.casUpdateProject(
    id,
    { status: 'ready', activeRunId: null },
    { status: 'healing', activeRunId: runId },
  );
  if (!moved) {
    await refundRunCredits(store, owner, runId, 'state_conflict').catch(() => {});
    return jsonError('STATE_CONFLICT', '状态冲突：项目正在处理中', { traceId });
  }
  traceId = runId;
  await recordTokenAction(store, { action: 'heal', owner });

  const { stream } = await enqueueAndStream({
    store,
    projectId: id,
    runId,
    kind: 'heal',
    payload: { currentVersionId: current.id, error: { message, stack } },
    signal: request.signal,
  });
  return sseResponse(stream);
}
