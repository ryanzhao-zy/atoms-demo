import type { SSEEvent } from '../types.ts';

/**
 * 用 fetch + ReadableStream 消费 POST SSE（EventSource 只支持 GET）。
 * 每帧格式：`data: {json}\n\n`
 */
export async function streamPost(
  url: string,
  body: unknown,
  opts: { signal?: AbortSignal; onEvent: (event: SSEEvent) => void },
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (!res.ok) {
    let message = `请求失败（${res.status}）`;
    try {
      const data = (await res.json()) as { error?: unknown };
      if (data && typeof data.error === 'string') message = data.error;
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }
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
        opts.onEvent(JSON.parse(payload) as SSEEvent);
      } catch {
        /* 忽略无法解析的帧 */
      }
    }
  };

  while (true) {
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
