import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getOwner } from '@/lib/owner';
import { jsonError } from '@/lib/errors';
import { requestCancelRun } from '@/lib/jobs';
import type { ProjectStatus } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/**
 * 显式取消当前运行（POST /api/projects/:id/cancel）：
 *  - 与 SSE 断流解耦：断流只停止订阅、任务继续跑（可续传）；取消走本接口；
 *  - 置 jobs.cancel_requested=1 并立即 abort 进程内 worker；跨进程 worker 由心跳感知；
 *  - 收口（CAS → ready/error、配额返还、error(CANCELLED)/done 事件）由 worker/orchestrator 统一完成。
 */
export async function POST(request: NextRequest, ctx: Ctx) {
  const traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  let body: { runId?: unknown } = {};
  try {
    body = (await request.json()) as { runId?: unknown };
  } catch {
    /* 允许空 body */
  }

  const store = getStore();
  const project = await store.getProject(id);
  const owner = getOwner(request);
  if (!project || !owner || project.owner !== owner) return jsonError('NOT_FOUND', '项目不存在', { traceId });
  if (project.status === 'ready' || project.status === 'error' || project.status === 'awaiting_approval') {
    return Response.json({ ok: true, runId: null, cancelRequested: 0, status: project.status });
  }
  const runId = typeof body.runId === 'string' && body.runId ? body.runId : project.activeRunId;
  if (!runId) return jsonError('STATE_CONFLICT', '当前没有可取消的运行', { traceId });
  let cancelRequested = await requestCancelRun(store, id, runId);
  // 等待取消收口（worker / orchestrator 的 CAS 与事件写入通常很快），避免调用方立即读详情时仍看到 building
  const deadline = Date.now() + 1500;
  let status: ProjectStatus = project.status;
  while (Date.now() < deadline) {
    const fresh = await store.getProject(id).catch(() => null);
    if (!fresh) break;
    status = fresh.status;
    if (status !== 'building' && status !== 'verifying' && status !== 'healing' && status !== 'planning') {
      break;
    }
    if (fresh.activeRunId !== runId) break;
    if (cancelRequested === 0) {
      cancelRequested = await requestCancelRun(store, id, runId).catch(() => 0);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return Response.json({ ok: true, runId, cancelRequested, status });
}
