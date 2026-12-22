import type { SSEEvent } from '../types.ts';
import { emitPerfEvent } from '../perf/bus.ts';

export interface StreamPostOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  onEvent?: (event: SSEEvent) => void;
}

export interface StreamPostResult {
  /** 非 SSE 的 JSON 响应（幂等重放等） */
  json?: unknown;
}

function extractErrorMessage(data: unknown, fallback: string): string {
  if (data && typeof data === 'object') {
    const err = (data as { error?: unknown }).error;
    if (typeof err === 'string') return err;
    if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
      return (err as { message: string }).message;
    }
    if (typeof (data as { message?: unknown }).message === 'string') return (data as { message: string }).message;
  }
  return fallback;
}

/** 逐帧读取 SSE 流（`data: {json}\n\n`） */
export async function readSSE(res: Response, onEvent: (event: SSEEvent) => void): Promise<void> {
  if (!res.body) throw new Error('响应没有内容');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const flushFrame = (frame: string) => {
    for (const line of frame.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload) continue;
      try {
        onEvent(JSON.parse(payload) as SSEEvent);
      } catch {
        /* 忽略无法解析的帧 */
      }
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let sep = buf.indexOf('\n\n');
    while (sep >= 0) {
      flushFrame(buf.slice(0, sep));
      buf = buf.slice(sep + 2);
      sep = buf.indexOf('\n\n');
    }
  }
  if (buf.trim()) flushFrame(buf);
}

/**
 * POST 请求，兼容两种响应：
 *  - SSE 流（text/event-stream）：逐帧回调 onEvent
 *  - JSON（幂等重放 / 错误信封）：返回 { json }
 * 非 2xx 抛出带错误信封 message 的 Error（附 code 属性）
 */
export async function streamPost(url: string, body: unknown, opts: StreamPostOptions = {}): Promise<StreamPostResult> {
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const startedAt = now();
  const elapsed = () => Math.round(now() - startedAt);
  let kind: 'sse' | 'json' = 'sse';
  let eventCount = 0;
  let firstEventMs: number | null = null;
  const types: Record<string, number> = {};
  // Web 性能调试：记录流式请求总耗时 / 首事件延迟 / 事件类型分布（总线关闭时 emit 为零开销 no-op）
  emitPerfEvent({ channel: 'stream', name: 'sse', status: 'start', data: { url } });
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(opts.headers ?? {}) },
      body: JSON.stringify(body),
      signal: opts.signal,
    });
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('application/json')) {
      kind = 'json';
      const data = (await res.json().catch(() => null)) as unknown;
      if (!res.ok) {
        const err = new Error(extractErrorMessage(data, `请求失败（${res.status}）`)) as Error & {
          code?: string;
          status?: number;
        };
        const code =
          data && typeof data === 'object'
            ? ((data as { error?: { code?: string } }).error?.code ?? undefined)
            : undefined;
        err.code = code;
        err.status = res.status;
        throw err;
      }
      emitPerfEvent({
        channel: 'stream',
        name: 'sse',
        status: 'ok',
        durMs: elapsed(),
        data: { url, kind, status: res.status, events: 0, firstEventMs: null, types: {} },
      });
      return { json: data };
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(text.slice(0, 200) || `请求失败（${res.status}）`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    await readSSE(res, (ev) => {
      eventCount += 1;
      if (firstEventMs === null) firstEventMs = elapsed();
      types[ev.type] = (types[ev.type] ?? 0) + 1;
      opts.onEvent?.(ev);
    });
    emitPerfEvent({
      channel: 'stream',
      name: 'sse',
      status: 'ok',
      durMs: elapsed(),
      data: { url, kind, status: res.status, events: eventCount, firstEventMs, types },
    });
    return {};
  } catch (error) {
    emitPerfEvent({
      channel: 'stream',
      name: 'sse',
      status: 'error',
      durMs: elapsed(),
      data: {
        url,
        kind,
        events: eventCount,
        firstEventMs,
        types,
        message: error instanceof Error ? error.message : String(error),
      },
    });
    throw error;
  }
}
