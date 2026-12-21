import type { SSEEvent } from '../types.ts';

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
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(opts.headers ?? {}) },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  const ct = res.headers.get('content-type') ?? '';
  if (ct.includes('application/json')) {
    const data = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) {
      const err = new Error(extractErrorMessage(data, `请求失败（${res.status}）`)) as Error & { code?: string; status?: number };
      const code = data && typeof data === 'object' ? ((data as { error?: { code?: string } }).error?.code ?? undefined) : undefined;
      err.code = code;
      err.status = res.status;
      throw err;
    }
    return { json: data };
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(text.slice(0, 200) || `请求失败（${res.status}）`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  await readSSE(res, (ev) => opts.onEvent?.(ev));
  return {};
}
