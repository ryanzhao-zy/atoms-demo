import type { SSEEvent } from './types.ts';

const encoder = new TextEncoder();

export function encodeSSE(event: SSEEvent): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify(event)}\n\n`);
}

export function sseResponse(
  stream: ReadableStream<Uint8Array>,
  headers?: Record<string, string>,
): Response {
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...headers,
    },
  });
}

export type EmitFn = (event: SSEEvent) => void;

/**
 * 把一个异步 producer 包成 SSE ReadableStream。
 * producer 内部负责 emit `done`；若意外抛错，兜底 emit error 并关闭。
 */
export function sseStream(
  producer: (emit: EmitFn, signal: AbortSignal) => Promise<void>,
  signal: AbortSignal,
  onClose?: () => void,
): ReadableStream<Uint8Array> {
  let closed = false;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit: EmitFn = (event) => {
        if (closed) return;
        try {
          controller.enqueue(encodeSSE(event));
        } catch {
          closed = true;
        }
      };
      try {
        await producer(emit, signal);
      } catch (err) {
        const message = err instanceof Error ? err.message : '服务异常';
        emit({ v: 1, ts: Date.now(), type: 'error', code: 'INTERNAL', message, retryable: false });
      } finally {
        onClose?.();
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
      }
    },
    cancel() {
      closed = true;
    },
  });
}
