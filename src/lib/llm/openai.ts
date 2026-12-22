import type { ChatChunk, ChatRequest, LLMProvider } from './types.ts';
import { AppError } from '../errors.ts';

export interface OpenAIProviderOptions {
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  timeoutMs?: number;
}

export interface ParsedChunk {
  text?: string;
  usage?: { promptTokens: number; completionTokens: number };
  error?: string;
  finishReason?: string | null;
}

/** 解析一行 chat.completions 流式 JSON（纯函数，便于单测） */
export function parseCompletionJson(data: string): ParsedChunk {
  let obj: unknown;
  try {
    obj = JSON.parse(data);
  } catch {
    return {};
  }
  if (!obj || typeof obj !== 'object') return {};
  const rec = obj as Record<string, unknown>;
  if (rec.error) {
    const e = rec.error;
    const message =
      typeof e === 'string'
        ? e
        : typeof e === 'object' && e && 'message' in e
          ? String((e as { message: unknown }).message)
          : JSON.stringify(e);
    return { error: message };
  }
  const out: ParsedChunk = {};
  const choices = Array.isArray(rec.choices) ? (rec.choices as Record<string, unknown>[]) : [];
  const choice = choices[0];
  if (choice) {
    if (typeof choice.finish_reason === 'string') out.finishReason = choice.finish_reason;
    const delta = choice.delta as Record<string, unknown> | undefined;
    if (delta && typeof delta.content === 'string' && delta.content.length > 0) {
      out.text = delta.content;
    } else {
      const message = choice.message as Record<string, unknown> | undefined;
      if (message && typeof message.content === 'string' && message.content.length > 0) {
        out.text = message.content;
      }
    }
  }
  const usage = rec.usage as Record<string, unknown> | undefined;
  if (usage && typeof usage === 'object') {
    const pt = Number(usage.prompt_tokens ?? 0);
    const ct = Number(usage.completion_tokens ?? 0);
    if (Number.isFinite(pt) || Number.isFinite(ct)) {
      out.usage = { promptTokens: Number.isFinite(pt) ? pt : 0, completionTokens: Number.isFinite(ct) ? ct : 0 };
    }
  }
  return out;
}

export function mapHttpError(status: number, bodyText: string): AppError {
  const snippet = bodyText.replace(/\s+/g, ' ').trim().slice(0, 240);
  if (status === 401 || status === 403) {
    return new AppError(`LLM 鉴权失败（${status}）：请检查 LLM_API_KEY 是否正确、是否有该模型权限`, 'LLM_AUTH');
  }
  if (status === 404) {
    return new AppError(`LLM 接口或模型不存在（404）：请检查 LLM_BASE_URL / LLM_MODEL。${snippet}`, 'LLM_BAD_OUTPUT');
  }
  if (status === 429) {
    return new AppError('LLM 服务限流或余额不足（429）：请稍后重试，或检查账户额度', 'LLM_RATE_LIMIT');
  }
  if (status >= 500) {
    return new AppError(`LLM 服务暂时不可用（${status}），请稍后重试`, 'INTERNAL', { retryable: true });
  }
  return new AppError(`LLM 请求失败（${status}）：${snippet}`, 'LLM_BAD_OUTPUT');
}

function withTimeout(signal: AbortSignal | undefined, ms: number): { signal: AbortSignal; dispose: () => void } {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) ctrl.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(new DOMException('LLM request timeout', 'TimeoutError')), ms);
  return {
    signal: ctrl.signal,
    dispose: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

export function createOpenAIProvider(options: OpenAIProviderOptions): LLMProvider {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const url = `${baseUrl}/chat/completions`;
  const timeoutMs = options.timeoutMs ?? (Number(process.env.LLM_TIMEOUT_MS) || 180_000);

  async function post(req: ChatRequest, signal: AbortSignal, extended: boolean): Promise<Response> {
    const model = req.model || options.defaultModel;
    const body: Record<string, unknown> = {
      model,
      messages: req.messages,
      stream: true,
      max_tokens: req.maxOutputTokens,
    };
    if (extended) {
      // 标准 OpenAI 扩展：末尾分片带 usage
      body.stream_options = { include_usage: true };
      // 可选：DeepSeek V4 等模型思考开关（LLM_THINKING=disabled|enabled）→ thinking: { type }
      const thinking = (process.env.LLM_THINKING || '').trim().toLowerCase();
      if (thinking === 'disabled' || thinking === 'enabled') body.thinking = { type: thinking };
      // 可选：阿里云百炼 Qwen 混合思考模型开关（LLM_ENABLE_THINKING=false|true）→ enable_thinking
      const enableThinking = (process.env.LLM_ENABLE_THINKING || '').trim().toLowerCase();
      if (enableThinking === 'true' || enableThinking === 'false') body.enable_thinking = enableThinking === 'true';
    }
    return fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  }

  async function* streamChat(req: ChatRequest): AsyncGenerator<ChatChunk> {
    const { signal, dispose } = withTimeout(req.signal, timeoutMs);
    try {
      let res = await post(req, signal, true);
      if (res.status === 400) {
        // 部分 OpenAI 兼容端点不识别 stream_options / thinking 等扩展字段：降级为最小请求体重试一次
        await res.text().catch(() => '');
        res = await post(req, signal, false);
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw mapHttpError(res.status, text);
      }
      if (!res.body) throw new AppError('LLM 响应没有内容', 'LLM_BAD_OUTPUT');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let finishReason: string | null = null;

      const handleLine = function* (rawLine: string): Generator<ChatChunk> {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) return;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') return;
        const parsed = parseCompletionJson(data);
        if (parsed.error) throw new AppError(`LLM 返回错误：${parsed.error}`, 'LLM_BAD_OUTPUT');
        if (parsed.finishReason) finishReason = parsed.finishReason;
        if (parsed.text) yield { type: 'text', text: parsed.text };
        if (parsed.usage) {
          yield {
            type: 'usage',
            promptTokens: parsed.usage.promptTokens,
            completionTokens: parsed.usage.completionTokens,
          };
        }
      };

      let finished = false;
      while (!finished) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl = buf.indexOf('\n');
        while (nl >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (line.trim() === 'data: [DONE]') {
            finished = true;
            break;
          }
          yield* handleLine(line);
          nl = buf.indexOf('\n');
        }
      }
      if (!finished && buf.trim()) {
        yield* handleLine(buf);
      }
      if (finishReason === 'length') {
        throw new AppError(
          '模型输出达到 max_tokens 上限被截断，请重试（或调大 LLM_MAX_OUTPUT_TOKENS）',
          'LLM_TRUNCATED',
        );
      }
    } finally {
      dispose();
    }
  }

  return { name: 'openai-compatible', streamChat };
}
