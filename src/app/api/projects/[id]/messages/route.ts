import { NextRequest } from 'next/server';
import type { SSEEvent } from '@/lib/types.ts';
import { sseEvent } from '@/lib/types.ts';
import { getStore } from '@/lib/store';
import { getClientIp, getOwner } from '@/lib/owner';
import { checkRateLimit } from '@/lib/rate-limit';
import { sseResponse, sseStream } from '@/lib/sse';
import { isRetryable, jsonError, toErrorCode, toErrorMessage } from '@/lib/errors';
import { getDeps } from '@/lib/agents/orchestrator';
import { callLLM } from '@/lib/agents/runs';
import { buildChatContext, heuristicIntent, parseIntentDecision, type ChatIntent } from '@/lib/agents/chat';
import { CHAT_SYSTEM, INTENT_SYSTEM } from '@/lib/llm/prompts';
import { enqueueAndStream, requestCancelRun } from '@/lib/jobs';
import { holdCredits, refundRunCredits, settleRunCredits } from '@/lib/billing';
import { recordTokenAction } from '@/lib/analytics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

function isAbort(err: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (err instanceof Error && err.name === 'AbortError');
}

function emit(emitFn: (event: SSEEvent) => void, event: Record<string, unknown> & { type: string }): void {
  emitFn(sseEvent(event as unknown as Omit<SSEEvent, 'v' | 'ts'>));
}

/**
 * 统一对话入口：
 *  - 先用 fast 模型判断意图（只读问答 chat / 迭代修改 edit；失败回退规则），不要求用户手动切模式；
 *  - chat：基于项目 / 计划 / 当前版本上下文流式回答（不写版本、不改项目状态），写 messages(kind=chat) 与 runs；
 *  - edit：走原迭代链路（CAS ready→building + edit job + 校验 / 探测 / 自愈），并额外写入 intent 事件。
 * 两类动作都先冻结 edit hold，chat 完成后按实际 tokens 结算退回差额，失败 / 取消全额退回。
 */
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
  if (content.length < 2) return jsonError('INVALID_ARGUMENT', '请输入至少 2 个字', { traceId });
  if (content.length > 1000) return jsonError('INVALID_ARGUMENT', '内容过长（最多 1000 字）', { traceId });

  const store = getStore();
  const project = await store.getProject(id);
  const owner = getOwner(request);
  if (!project || !owner || project.owner !== owner) return jsonError('NOT_FOUND', '项目不存在', { traceId });
  if (project.status !== 'ready' || !project.currentVersionId) {
    return jsonError('STATE_CONFLICT', `当前状态不可对话（status=${project.status}）`, { traceId });
  }
  const current = await store.getVersion(project.currentVersionId);
  if (!current) return jsonError('STATE_CONFLICT', '当前版本不存在', { traceId });

  const rl = await checkRateLimit(store, getClientIp(request));
  if (!rl.ok) {
    return jsonError('RATE_LIMITED', rl.message, { traceId, headers: { 'Retry-After': String(rl.retryAfterSec) } });
  }

  const runId = crypto.randomUUID();
  traceId = runId;
  const credit = await holdCredits(store, owner, runId, 'edit');
  if (!credit.ok) {
    return jsonError(
      'INSUFFICIENT_CREDITS',
      `积分不足：本次需要冻结 ${credit.needed ?? credit.hold} 积分，当前余额 ${credit.balance}。请先到「充值」页输入充值码充值后再试。`,
      { traceId },
    );
  }

  const deps = getDeps();

  // 1) 意图路由：chat（只读问答）/ edit（迭代修改）；模型不可用时回退规则
  let intent: ChatIntent;
  try {
    const routed = await callLLM({
      deps,
      projectId: id,
      runId,
      agent: 'mike',
      modelRole: 'fast',
      purpose: 'intent',
      messages: [
        { role: 'system', content: INTENT_SYSTEM },
        { role: 'user', content },
      ],
      signal: request.signal,
      maxOutputTokens: 64,
      meta: { step: 'intent' },
    });
    intent = parseIntentDecision(routed.text, content).intent;
  } catch (err) {
    if (isAbort(err, request.signal)) {
      await refundRunCredits(store, owner, runId, 'cancelled').catch(() => {});
      return jsonError('CANCELLED', '请求已取消', { traceId, status: 499 });
    }
    intent = heuristicIntent(content);
  }
  if (request.signal.aborted) {
    await refundRunCredits(store, owner, runId, 'cancelled').catch(() => {});
    return jsonError('CANCELLED', '请求已取消', { traceId, status: 499 });
  }

  // 2) 迭代修改：沿用 CAS + edit job + 校验 / 探测 / 自愈
  if (intent === 'edit') {
    const moved = await store.casUpdateProject(
      id,
      { status: 'ready', activeRunId: null },
      { status: 'building', activeRunId: runId },
    );
    if (!moved) {
      await refundRunCredits(store, owner, runId, 'state_conflict').catch(() => {});
      return jsonError('STATE_CONFLICT', '状态冲突：项目正在处理中', { traceId });
    }
    // 取消竞态：分类期间 / CAS 之后客户端已断流，回滚状态并退回冻结积分，不留下悬挂的 building
    if (request.signal.aborted) {
      await store
        .casUpdateProject(id, { status: 'building', activeRunId: runId }, { status: 'ready', activeRunId: null })
        .catch(() => false);
      await refundRunCredits(store, owner, runId, 'cancelled').catch(() => {});
      return jsonError('CANCELLED', '请求已取消', { traceId, status: 499 });
    }
    await store.addMessage({ projectId: id, role: 'user', kind: 'edit', content }).catch(() => {});
    await recordTokenAction(store, { action: 'edit', owner });

    const { stream } = await enqueueAndStream({
      store,
      projectId: id,
      runId,
      kind: 'edit',
      payload: { currentVersionId: current.id, instruction: content },
      preEvents: [{ type: 'intent', intent: 'edit' }],
      signal: request.signal,
    });
    // 入队完成后若客户端已取消：立即走取消收口（覆盖 /cancel 早于入队的竞态）
    if (request.signal.aborted) {
      await requestCancelRun(store, id, runId).catch(() => {});
    } else {
      request.signal.addEventListener('abort', () => void requestCancelRun(store, id, runId).catch(() => {}), {
        once: true,
      });
    }
    return sseResponse(stream);
  }

  // 3) 只读问答：流式回答，不写版本 / 不迁移项目状态
  const [plans, history] = await Promise.all([store.listPlans(id), store.listMessages(id)]);
  const latestPlan =
    plans.length > 0 ? plans.reduce((best, p) => (p.version >= best.version ? p : best), plans[0]!) : null;
  const chatPrompt = buildChatContext({
    project,
    plan: latestPlan,
    version: current,
    messages: history,
    question: content,
  });
  await store.addMessage({ projectId: id, role: 'user', kind: 'chat', content }).catch(() => {});

  const stream = sseStream(async (emitFn, signal) => {
    emit(emitFn, { type: 'intent', intent: 'chat' });
    let reply = '';
    try {
      const result = await callLLM({
        deps,
        projectId: id,
        runId,
        agent: 'mike',
        modelRole: 'fast',
        purpose: 'chat',
        messages: [
          { role: 'system', content: CHAT_SYSTEM },
          { role: 'user', content: chatPrompt },
        ],
        signal,
        maxOutputTokens: 1024,
        onDelta: (text) => emit(emitFn, { type: 'delta', agent: 'mike', text }),
        meta: { step: 'chat' },
      });
      reply = result.text.trim();
      if (reply) {
        await store.addMessage({ projectId: id, role: 'assistant', kind: 'chat', content: reply }).catch(() => {});
      }
      await settleRunCredits(store, owner, id, runId).catch(() => {});
      emit(emitFn, { type: 'done', projectId: id, status: project.status });
    } catch (err) {
      const aborted = isAbort(err, signal);
      await refundRunCredits(store, owner, runId, aborted ? 'cancelled' : 'chat_failed').catch(() => {});
      if (!aborted) {
        const code = toErrorCode(err);
        emit(emitFn, {
          type: 'error',
          code,
          message: toErrorMessage(err),
          retryable: isRetryable(code),
          traceId: runId,
        });
        emit(emitFn, { type: 'done', projectId: id, status: project.status });
      }
    }
  }, request.signal);
  return sseResponse(stream);
}
