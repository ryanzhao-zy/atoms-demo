import type { RunEventDTO } from '../types.ts';
import type { Store } from '../store/types.ts';
import { waitForRunEvent } from './event-bus.ts';

const encoder = new TextEncoder();

function eventTypeOf(payload: string): string | null {
  try {
    const obj = JSON.parse(payload) as { type?: unknown };
    return typeof obj?.type === 'string' ? obj.type : null;
  } catch {
    return null;
  }
}

export interface RunEventStreamOptions {
  store: Store;
  projectId: string;
  runId?: string | null;
  /** 只回放 id > afterId 的事件（新请求取入队前快照；续传取 Last-Event-ID / after） */
  afterId: number;
  /** 传入本次 job 以便 worker 终态后收流；GET 续传不传 */
  jobId?: string;
  signal?: AbortSignal;
  pollMs?: number;
  heartbeatMs?: number;
  maxDurationMs?: number;
}

/**
 * 持久化事件流（SSE）：从 `run_events` 读取并按全局 id 递增下发。
 *  - 每帧：`id: <eventId>\ndata: <event json>\n\n`（客户端可用 Last-Event-ID 续传）
 *  - 本地 worker 写入后即时唤醒；跨实例场景按 pollMs 轮询 DB 兜底
 *  - 遇到 `done` 事件或 job / 项目终态后收流；客户端断开只停止订阅，不取消后台任务
 */
export function streamRunEvents(opts: RunEventStreamOptions): ReadableStream<Uint8Array> {
  const { store, projectId, jobId } = opts;
  const runId = opts.runId ?? undefined;
  const pollMs = Math.max(20, Number(process.env.SSE_POLL_MS) || opts.pollMs || 80);
  const heartbeatMs = Math.max(500, Number(process.env.SSE_HEARTBEAT_MS) || opts.heartbeatMs || 15_000);
  const maxDurationMs = opts.maxDurationMs ?? (Number(process.env.SSE_MAX_DURATION_MS) || 10 * 60_000);

  let closed = false;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  const ownAbort = new AbortController();
  const external = opts.signal;
  const onExternalAbort = () => ownAbort.abort();
  if (external) {
    if (external.aborted) ownAbort.abort();
    else external.addEventListener('abort', onExternalAbort, { once: true });
  }

  const cleanup = () => {
    closed = true;
    external?.removeEventListener('abort', onExternalAbort);
  };
  const send = (chunk: string) => {
    if (closed || !controllerRef) return;
    try {
      controllerRef.enqueue(encoder.encode(chunk));
    } catch {
      closed = true;
    }
  };
  const writeEvent = (ev: RunEventDTO) => send(`id: ${ev.id}\ndata: ${ev.payload}\n\n`);

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      void (async () => {
        let cursor = opts.afterId;
        const startedAt = Date.now();
        let lastWriteAt = Date.now();
        let sawDone = false;
        const drain = async (): Promise<number> => {
          const events = await store.listRunEvents({ projectId, runId, afterId: cursor, limit: 200 });
          for (const ev of events) {
            writeEvent(ev);
            cursor = ev.id;
            if (eventTypeOf(ev.payload) === 'done') sawDone = true;
          }
          if (events.length > 0) lastWriteAt = Date.now();
          return events.length;
        };
        try {
          send(': connected\n\n');
          while (!closed && !ownAbort.signal.aborted) {
            await drain();
            if (sawDone) break;

            if (jobId) {
              const job = await store.getJob(jobId);
              if (job && job.status !== 'queued' && job.status !== 'running') {
                // job 已终态：worker 在 completeJob 前已把所有事件落库，再排空一次即可收流
                await drain();
                break;
              }
            } else {
              // 续传订阅：回放完且项目已不在进行中（无 activeRunId 且非非终态）即收流
              const project = await store.getProject(projectId);
              if (
                project &&
                !project.activeRunId &&
                !['planning', 'building', 'verifying', 'healing'].includes(project.status)
              ) {
                await drain();
                break;
              }
            }

            if (Date.now() - startedAt > maxDurationMs) break;
            if (Date.now() - lastWriteAt >= heartbeatMs) {
              send(': ping\n\n');
              lastWriteAt = Date.now();
            }
            await waitForRunEvent(projectId, pollMs, ownAbort.signal);
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : '事件流异常';
          send(
            `data: ${JSON.stringify({ v: 1, ts: Date.now(), type: 'error', code: 'INTERNAL', message, retryable: true })}\n\n`,
          );
        } finally {
          cleanup();
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
      })();
    },
    cancel() {
      cleanup();
      ownAbort.abort();
    },
  });
}
