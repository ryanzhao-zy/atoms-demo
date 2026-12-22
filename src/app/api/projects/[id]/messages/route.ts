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

/** 对话迭代：基于当前版本 HTML + 修改要求 → 新候选版本 → verifying + probe_request（SSE） */
export async function POST(request: NextRequest, ctx: Ctx) {
  let traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  let body: { content?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('INVALID_ARGUMENT', '请求格式错误', { traceId });
  }
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (content.length < 2) return jsonError('INVALID_ARGUMENT', '请描述你想要的修改（至少 2 个字）', { traceId });
  if (content.length > 1000) return jsonError('INVALID_ARGUMENT', '修改描述过长（最多 1000 字）', { traceId });

  const store = getStore();
  const project = await store.getProject(id);
  const owner = getOwner(request);
  if (!project || !owner || project.owner !== owner) return jsonError('NOT_FOUND', '项目不存在', { traceId });
  if (project.status !== 'ready' || !project.currentVersionId) {
    return jsonError('STATE_CONFLICT', `当前状态不可迭代（status=${project.status}）`, { traceId });
  }
  const current = await store.getVersion(project.currentVersionId);
  if (!current) return jsonError('STATE_CONFLICT', '当前版本不存在', { traceId });

  const rl = await checkRateLimit(store, getClientIp(request));
  if (!rl.ok) {
    return jsonError('RATE_LIMITED', rl.message, { traceId, headers: { 'Retry-After': String(rl.retryAfterSec) } });
  }

  const runId = crypto.randomUUID();
  const credit = await holdCredits(store, owner, runId, 'edit');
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
    { status: 'building', activeRunId: runId },
  );
  if (!moved) {
    await refundRunCredits(store, owner, runId, 'state_conflict').catch(() => {});
    return jsonError('STATE_CONFLICT', '状态冲突：项目正在处理中', { traceId });
  }
  traceId = runId;

  await store.addMessage({ projectId: id, role: 'user', kind: 'edit', content }).catch(() => {});
  await recordTokenAction(store, { action: 'edit', owner });

  const { stream } = await enqueueAndStream({
    store,
    projectId: id,
    runId,
    kind: 'edit',
    payload: { currentVersionId: current.id, instruction: content },
    signal: request.signal,
  });
  return sseResponse(stream);
}
