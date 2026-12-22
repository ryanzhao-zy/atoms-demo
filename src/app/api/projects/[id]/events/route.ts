import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { jsonError } from '@/lib/errors';
import { sseResponse } from '@/lib/sse';
import { ensureWorkerStarted, streamRunEvents } from '@/lib/jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

/**
 * SSE 断线续传 / 事件回放：
 *  - `Last-Event-ID` 请求头（EventSource 自动携带）或 `?after=<eventId>`：只回放该 id 之后的事件并继续跟随；
 *  - `?run=<runId>`：未给游标时从该 run 的第一条事件开始回放（刷新页面恢复当前运行）；
 *  - 都不传：从当前最新事件之后开始跟随（只看新事件）。
 * 只读、不触发任何状态迁移；客户端断开只停止订阅，不取消后台任务。
 */
export async function GET(request: NextRequest, ctx: Ctx) {
  const traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) return jsonError('NOT_FOUND', '项目不存在', { traceId });

  const runId = request.nextUrl.searchParams.get('run') || request.nextUrl.searchParams.get('runId') || undefined;
  const rawAfter = request.nextUrl.searchParams.get('after') ?? request.headers.get('last-event-id');
  let afterId: number;
  if (rawAfter !== null && rawAfter.trim() !== '' && Number.isFinite(Number(rawAfter)) && Number(rawAfter) >= 0) {
    afterId = Math.floor(Number(rawAfter));
  } else if (runId) {
    const first = await store.getFirstRunEventId(id, runId);
    afterId = first !== null ? first - 1 : await store.getLatestRunEventId(id);
  } else {
    afterId = await store.getLatestRunEventId(id);
  }

  ensureWorkerStarted();
  const stream = streamRunEvents({ store, projectId: id, runId, afterId, signal: request.signal });
  return sseResponse(stream);
}
