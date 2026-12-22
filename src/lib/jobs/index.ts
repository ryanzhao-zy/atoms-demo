import type { Store } from '../store/types.ts';
import type { JobDTO, JobKind, RunEventDTO, SSEEvent } from '../types.ts';
import { sseEvent } from '../types.ts';
import { notifyRunEvent } from './event-bus.ts';
import { streamRunEvents } from './stream.ts';
import { cancelRunInProcess, ensureWorkerStarted } from './worker.ts';

export type RawSSEEvent = Record<string, unknown> & { type: string };

/** 给路由产出的原始事件补齐 SSE 封套（v/ts），与 orchestrator 的 send() 同源（sseEvent） */
export function buildSseEvent(raw: RawSSEEvent): SSEEvent {
  return sseEvent(raw as unknown as Omit<SSEEvent, 'v' | 'ts'>);
}

export async function appendRunEvent(
  store: Store,
  input: { projectId: string; runId?: string | null; event: SSEEvent },
): Promise<RunEventDTO> {
  const ev = await store.appendRunEvent({
    projectId: input.projectId,
    runId: input.runId ?? null,
    type: input.event.type,
    payload: JSON.stringify(input.event),
  });
  notifyRunEvent(input.projectId);
  return ev;
}

export interface EnqueueAndStreamOptions {
  store: Store;
  projectId: string;
  runId: string;
  kind: JobKind;
  payload?: Record<string, unknown>;
  /** 入队前由路由写入事件流的事件（如 project / plan_approved），保证排在 worker 事件之前 */
  preEvents?: RawSSEEvent[];
  signal?: AbortSignal;
}

/**
 * 入队任务并返回订阅该任务事件流的 SSE ReadableStream：
 *  1) 先记录游标（当前项目最大事件 id），避免把历史 run 的事件重播；
 *  2) 写入 preEvents（若有）；
 *  3) 入队 job + 唤醒 worker；
 *  4) 订阅 afterId 之后的事件，job 终态 / done 事件后收流。
 * 客户端断流只停止订阅，不取消后台任务；取消走 POST /api/projects/:id/cancel。
 */
export async function enqueueAndStream(
  opts: EnqueueAndStreamOptions,
): Promise<{ job: JobDTO; stream: ReadableStream<Uint8Array> }> {
  const { store, projectId, runId, kind, payload = {}, signal } = opts;
  const afterId = await store.getLatestRunEventId(projectId);
  for (const raw of opts.preEvents ?? []) {
    await appendRunEvent(store, { projectId, runId, event: buildSseEvent(raw) });
  }
  const job = await store.enqueueJob({ projectId, runId, kind, payload });
  ensureWorkerStarted();
  const stream = streamRunEvents({ store, projectId, runId, afterId, jobId: job.id, signal });
  return { job, stream };
}

/** 请求取消：DB 标记 + 进程内立即 abort（跨进程由 worker 心跳感知） */
export async function requestCancelRun(store: Store, projectId: string, runId: string): Promise<number> {
  const n = await store.requestCancelJob(projectId, runId);
  cancelRunInProcess(projectId, runId);
  ensureWorkerStarted();
  return n;
}

export { streamRunEvents } from './stream.ts';
export { ensureWorkerStarted, cancelRunInProcess, startWorkerLoop, processNextJob, executeJob } from './worker.ts';
