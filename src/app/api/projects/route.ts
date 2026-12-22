import { NextRequest } from 'next/server';
import { getReadStore, getStore } from '@/lib/store';
import { getClientIp, getOwner, resolveOwner } from '@/lib/owner';
import { checkRateLimit } from '@/lib/rate-limit';
import { makeSlug } from '@/lib/slug';
import { sseResponse, sseStream } from '@/lib/sse';
import { dailyQuotaLimit } from '@/lib/contracts/policy';
import {
  hashRequest,
  idempotencyKeyFrom,
  lookupIdempotent,
  releaseIdempotent,
  reserveIdempotent,
} from '@/lib/idempotency';
import { errorResponseFrom, isRetryable, jsonError, toErrorCode, toErrorMessage } from '@/lib/errors';
import { enqueueAndStream } from '@/lib/jobs';
import { holdCredits, refundRunCredits } from '@/lib/billing';
import { recordTokenAction } from '@/lib/analytics';
import { reapStale } from '@/lib/reaper';
import { getProvider, resolveModel } from '@/lib/llm/models';
import { HOME_CHAT_SYSTEM, HOME_INTENT_SYSTEM } from '@/lib/llm/prompts';
import { heuristicHomeIntent, parseHomeIntentDecision, type HomeIntent } from '@/lib/agents/chat';
import { sseEvent, type ProjectDTO, type SSEEvent } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const store = getStore();
  await reapStale(store).catch(() => {});
  const headers: Record<string, string> = {};
  let mine: ProjectDTO[] = [];
  const owner = getOwner(request);
  if (owner) {
    mine = await store.listProjectsByOwner(owner);
  } else {
    const resolved = resolveOwner(request);
    if (resolved.setCookie) headers['Set-Cookie'] = resolved.setCookie;
  }
  // Gallery 种子列表允许复制延迟（走只读副本，未配置即主库；副本异常回退主库）
  const seeds = await getReadStore()
    .listSeedProjects()
    .catch(() => store.listSeedProjects());
  // 项目列表的 traceId 入口：每个项目的最近一次运行（进行中时回退 activeRunId）
  const latestTraceIds: Record<string, string> = {};
  const latest = await Promise.all(
    mine.map(
      async (p) => [p.id, (await store.getLatestRunId(p.id).catch(() => null)) ?? p.activeRunId ?? null] as const,
    ),
  );
  for (const [projectId, runId] of latest) {
    if (runId) latestTraceIds[projectId] = runId;
  }
  return Response.json({ mine, seeds, latestTraceIds }, { headers });
}

function emitEvent(emit: (event: SSEEvent) => void, event: Record<string, unknown> & { type: string }): void {
  emit(sseEvent(event as unknown as Omit<SSEEvent, 'v' | 'ts'>));
}

async function classifyHomeIntent(prompt: string, signal: AbortSignal): Promise<HomeIntent> {
  const spec = resolveModel('fast');
  const provider = getProvider().provider;
  let text = '';
  for await (const chunk of provider.streamChat({
    purpose: 'home_intent',
    model: spec.model,
    messages: [
      { role: 'system', content: HOME_INTENT_SYSTEM },
      { role: 'user', content: prompt },
    ],
    maxOutputTokens: 32,
    signal,
  })) {
    if (chunk.type === 'text') text += chunk.text;
  }
  return parseHomeIntentDecision(text, prompt).intent;
}

/** 首页只读对话：问候 / 咨询由 Mike 直接流式回答，不创建项目、不扣配额 / 积分 */
function homeChatStream(prompt: string, signal: AbortSignal): ReadableStream<Uint8Array> {
  const spec = resolveModel('fast');
  const provider = getProvider().provider;
  return sseStream(async (emit, sig) => {
    emitEvent(emit, { type: 'intent', intent: 'chat' });
    try {
      for await (const chunk of provider.streamChat({
        purpose: 'home_chat',
        model: spec.model,
        messages: [
          { role: 'system', content: HOME_CHAT_SYSTEM },
          { role: 'user', content: prompt },
        ],
        maxOutputTokens: 512,
        signal: sig,
      })) {
        if (chunk.type === 'text' && chunk.text) {
          emitEvent(emit, { type: 'delta', agent: 'mike', text: chunk.text });
        }
      }
    } catch (err) {
      if (sig.aborted || (err instanceof Error && err.name === 'AbortError')) return;
      const code = toErrorCode(err);
      emitEvent(emit, {
        type: 'error',
        code,
        message: toErrorMessage(err),
        retryable: isRetryable(code),
        traceId: crypto.randomUUID(),
      });
    }
    if (!sig.aborted) emitEvent(emit, { type: 'chat_done' });
  }, signal);
}

export async function POST(request: NextRequest) {
  let traceId = crypto.randomUUID();
  let body: { prompt?: unknown; mode?: unknown; seed?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('INVALID_ARGUMENT', '请求格式错误', { traceId });
  }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (prompt.length < 2) return jsonError('INVALID_ARGUMENT', '请至少输入 2 个字的需求描述', { traceId });
  if (prompt.length > 2000) return jsonError('INVALID_ARGUMENT', '需求描述过长（最多 2000 字）', { traceId });
  const mode: 'review' | 'fast' = body.mode === 'fast' ? 'fast' : 'review';
  const isSeed = body.seed === true && process.env.ALLOW_SEED === '1';

  const store = getStore();
  let owner = 'seed';
  let setCookie: string | undefined;
  let quotaHeld = false;
  let creditHeld = false;
  let idemKey: string | null = null;
  let idemReserved = false;
  let createdProject: ProjectDTO | null = null;
  let rateLimitChecked = false;
  const id = crypto.randomUUID();
  const slug = makeSlug();
  const runId = crypto.randomUUID();

  try {
    if (!isSeed) {
      const resolved = resolveOwner(request);
      owner = resolved.owner;
      setCookie = resolved.setCookie;
      idemKey = idempotencyKeyFrom(request);
      const requestHash = hashRequest({ prompt, mode });

      // 1) 只读检查已有幂等记录：重放 / 冲突在限流、配额之前短路，不产生副作用
      if (idemKey) {
        const found = await lookupIdempotent(store, { owner, key: idemKey, requestHash });
        if (found.kind === 'replay') return found.response;
        if (found.kind === 'conflict')
          return jsonError('IDEMPOTENCY_CONFLICT', '相同的 Idempotency-Key 被用于不同的请求体', { traceId });
      }

      // 首页由 Agent 自动判断：问候 / 咨询 → Mike 只读回答（不建项目）；明确的应用需求才进入创建流程
      if (heuristicHomeIntent(prompt) === 'chat') {
        const chatRl = await checkRateLimit(store, getClientIp(request));
        if (!chatRl.ok) {
          return jsonError('RATE_LIMITED', chatRl.message, {
            traceId,
            headers: { 'Retry-After': String(chatRl.retryAfterSec) },
          });
        }
        rateLimitChecked = true;
        let intent: HomeIntent = 'chat';
        try {
          intent = await classifyHomeIntent(prompt, request.signal);
        } catch (err) {
          if (request.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
            return jsonError('CANCELLED', '请求已取消', { traceId, status: 499 });
          }
          intent = heuristicHomeIntent(prompt);
        }
        if (intent === 'chat') return sseResponse(homeChatStream(prompt, request.signal));
      }

      // 2) 准入（限流 / 积分冻结 / 每日次数配额）：失败不占用幂等键
      if (!rateLimitChecked) {
        const rl = await checkRateLimit(store, getClientIp(request));
        if (!rl.ok) {
          return jsonError('RATE_LIMITED', rl.message, {
            traceId,
            headers: { 'Retry-After': String(rl.retryAfterSec) },
          });
        }
      }

      // 商业化：余额不足以冻结本次 run 预估积分时拒绝（余额为 0 不允许使用 agent）
      const credit = await holdCredits(store, owner, runId, 'planning', { fast: mode === 'fast' });
      if (!credit.ok) {
        return jsonError(
          'INSUFFICIENT_CREDITS',
          `积分不足：本次需要冻结 ${credit.needed ?? credit.hold} 积分，当前余额 ${credit.balance}。请先到「充值」页输入充值码充值后再试。`,
          { traceId },
        );
      }
      creditHeld = true;

      const quota = await store.consumeQuota(owner, dailyQuotaLimit());
      if (!quota.ok) {
        creditHeld = false;
        await refundRunCredits(store, owner, runId, 'quota_exceeded').catch(() => {});
        return jsonError(
          'QUOTA_EXCEEDED',
          `今日生成配额已用完（${quota.used}/${quota.limit}），请明天再试或体验示例应用`,
          { traceId },
        );
      }
      quotaHeld = true;

      // 3) 原子占位：并发同键请求只有一个能继续创建；失败 / 占位冲突时释放本次配额
      if (idemKey) {
        const reserved = await reserveIdempotent(store, {
          owner,
          key: idemKey,
          endpoint: 'POST /api/projects',
          requestHash,
          resourceId: id,
          responseBody: JSON.stringify({ projectId: id, slug, replayed: true }),
        });
        if (reserved.kind !== 'proceed') {
          quotaHeld = false;
          await store.refundQuota(owner).catch(() => {});
          creditHeld = false;
          await refundRunCredits(store, owner, runId, 'idempotency_conflict').catch(() => {});
          if (reserved.kind === 'replay') return reserved.response;
          return jsonError('IDEMPOTENCY_CONFLICT', '相同的 Idempotency-Key 被用于不同的请求体', { traceId });
        }
        idemReserved = true;
      }
    }

    const project = await store.createProject({
      id,
      slug,
      owner,
      title: '未命名应用',
      initialPrompt: prompt,
      status: 'planning',
      isSeed,
      activeRunId: runId,
    });
    createdProject = project;
    // 运行启动后：traceId = runId（一次用户动作 = 一条可追踪链路）
    traceId = runId;
    await recordTokenAction(store, { action: 'planning', owner });

    const { stream } = await enqueueAndStream({
      store,
      projectId: project.id,
      runId,
      kind: 'planning',
      payload: { prompt, mode },
      preEvents: [{ type: 'project', project: { id: project.id, slug: project.slug, title: project.title } }],
      signal: request.signal,
    });

    const headers: Record<string, string> = { 'X-Project-Id': project.id };
    if (setCookie) headers['Set-Cookie'] = setCookie;
    return sseResponse(stream, headers);
  } catch (err) {
    // 资源未创建：回滚幂等占位、配额与积分冻结，避免失败请求留下可重放的 200 记录
    if (idemReserved && idemKey && !createdProject) await releaseIdempotent(store, owner, idemKey);
    if (creditHeld && !createdProject) {
      creditHeld = false;
      await refundRunCredits(store, owner, runId, 'admission_failed').catch(() => {});
    }
    if (quotaHeld && !createdProject) {
      quotaHeld = false;
      await store.refundQuota(owner).catch(() => {});
    }
    return errorResponseFrom(err, traceId);
  }
}
