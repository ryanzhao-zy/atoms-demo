import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getClientIp, getOwner, resolveOwner } from '@/lib/owner';
import { checkRateLimit } from '@/lib/rate-limit';
import { makeSlug } from '@/lib/slug';
import { sseResponse, sseStream } from '@/lib/sse';
import { dailyQuotaLimit } from '@/lib/contracts/policy';
import { beginIdempotent, hashRequest, idempotencyKeyFrom } from '@/lib/idempotency';
import { errorResponseFrom, jsonError } from '@/lib/errors';
import { getDeps, runPlanning, send } from '@/lib/agents/orchestrator';
import { reapStale } from '@/lib/reaper';
import type { ProjectDTO } from '@/lib/types';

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
  const seeds = await store.listSeedProjects();
  return Response.json({ mine, seeds }, { headers });
}

export async function POST(request: NextRequest) {
  const traceId = crypto.randomUUID();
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
  const id = crypto.randomUUID();
  const slug = makeSlug();
  const runId = crypto.randomUUID();

  try {
    if (!isSeed) {
      const resolved = resolveOwner(request);
      owner = resolved.owner;
      setCookie = resolved.setCookie;

      // 幂等：同键同 body 重放首次响应；同键不同 body → 409
      const idemKey = idempotencyKeyFrom(request);
      if (idemKey) {
        const begin = await beginIdempotent(store, {
          owner,
          key: idemKey,
          endpoint: 'POST /api/projects',
          requestHash: hashRequest({ prompt, mode }),
          resourceId: id,
          responseBody: JSON.stringify({ projectId: id, slug, replayed: false }),
        });
        if (begin.kind === 'replay') return begin.response;
        if (begin.kind === 'conflict') return jsonError('IDEMPOTENCY_CONFLICT', '相同的 Idempotency-Key 被用于不同的请求体', { traceId });
      }

      const rl = checkRateLimit(getClientIp(request));
      if (!rl.ok) return jsonError('RATE_LIMITED', rl.message, { traceId, headers: { 'Retry-After': '60' } });

      const quota = await store.consumeQuota(owner, dailyQuotaLimit());
      if (!quota.ok) {
        return jsonError('QUOTA_EXCEEDED', `今日生成配额已用完（${quota.used}/${quota.limit}），请明天再试或体验示例应用`, { traceId });
      }
      quotaHeld = true;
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

    const deps = getDeps();
    const stream = sseStream(async (emit, signal) => {
      send(emit, { type: 'project', project: { id: project.id, slug: project.slug, title: project.title } });
      await runPlanning(deps, { project, prompt, mode, runId }, emit, signal);
    }, request.signal);

    const headers: Record<string, string> = {};
    if (setCookie) headers['Set-Cookie'] = setCookie;
    return sseResponse(stream, headers);
  } catch (err) {
    if (quotaHeld) await store.refundQuota(owner).catch(() => {});
    return errorResponseFrom(err, traceId);
  }
}
