import { createHash, randomBytes } from 'node:crypto';

/**
 * 轻量外部 APM（OpenTelemetry OTLP/HTTP JSON 协议，零 SDK 依赖）：
 *  - 配置 `APM_OTLP_ENDPOINT`（如 `https://otlp.example.com/v1/traces`）后启用；
 *    未配置时所有埋点为 no-op，不产生网络请求，不影响主链路面延迟。
 *  - 导出失败静默吞掉（fire-and-forget，带超时），绝不阻塞业务请求。
 *  - traceId 优先复用业务 traceId（runId），把 LLM / 工具 / 任务步骤串成同一条链路。
 */
export interface ApmSpan {
  name: string;
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  startTimeMs: number;
  endTimeMs: number;
  attributes: Record<string, string | number | boolean | undefined>;
  status: 'ok' | 'error';
  errorMessage?: string;
}

export interface ApmSpanHandle {
  set(attributes: Record<string, string | number | boolean | undefined>): void;
  end(attributes?: Record<string, string | number | boolean | undefined>): void;
  fail(err: unknown, attributes?: Record<string, string | number | boolean | undefined>): void;
}

export function isApmEnabled(): boolean {
  return Boolean((process.env.APM_OTLP_ENDPOINT || '').trim());
}

export function normalizeTraceId(raw?: string): string {
  const hex = (raw || '').replace(/-/g, '').toLowerCase();
  if (/^[0-9a-f]{32}$/.test(hex)) return hex;
  if (raw) return createHash('sha256').update(raw).digest('hex').slice(0, 32);
  return randomBytes(16).toString('hex');
}

function otlpValue(v: string | number | boolean): Record<string, unknown> {
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v };
  }
  if (typeof v === 'boolean') return { boolValue: v };
  return { stringValue: v };
}

/** 纯函数：把内部 span 转成 OTLP/HTTP JSON（便于单测与任意后端接入） */
export function buildOtlpPayload(span: ApmSpan, serviceName = (process.env.APM_SERVICE_NAME || 'nucleus').trim()) {
  const traceId = normalizeTraceId(span.traceId);
  const spanId = span.spanId ?? randomBytes(8).toString('hex');
  const attributes: Array<{ key: string; value: Record<string, unknown> }> = [];
  for (const [key, value] of Object.entries(span.attributes)) {
    if (value === undefined) continue;
    attributes.push({ key, value: otlpValue(value) });
  }
  attributes.push({ key: 'nucleus.status', value: { stringValue: span.status } });
  if (span.errorMessage) {
    attributes.push({ key: 'nucleus.error_message', value: { stringValue: span.errorMessage.slice(0, 500) } });
  }
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [{ key: 'service.name', value: { stringValue: serviceName || 'nucleus' } }],
        },
        scopeSpans: [
          {
            scope: { name: 'nucleus', version: '1.0.0' },
            spans: [
              {
                traceId,
                spanId,
                parentSpanId: span.parentSpanId,
                name: span.name,
                kind: 1,
                startTimeUnixNano: String(BigInt(Math.max(0, Math.round(span.startTimeMs))) * 1_000_000n),
                endTimeUnixNano: String(BigInt(Math.max(0, Math.round(span.endTimeMs))) * 1_000_000n),
                attributes,
                status: { code: span.status === 'error' ? 2 : 1, message: span.errorMessage?.slice(0, 500) },
              },
            ],
          },
        ],
      },
    ],
  };
}

export function exportSpan(span: ApmSpan): void {
  const endpoint = (process.env.APM_OTLP_ENDPOINT || '').trim();
  if (!endpoint) return;
  const timeoutMs = Number(process.env.APM_TIMEOUT_MS) || 2000;
  try {
    void fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildOtlpPayload(span)),
      signal: AbortSignal.timeout(timeoutMs),
    }).catch(() => {});
  } catch {
    /* 导出失败绝不影响主流程 */
  }
}

export function startSpan(
  name: string,
  attributes: Record<string, string | number | boolean | undefined> = {},
  opts: { traceId?: string; parentSpanId?: string } = {},
): ApmSpanHandle {
  if (!isApmEnabled()) {
    return { set: () => {}, end: () => {}, fail: () => {} };
  }
  const startedAt = Date.now();
  const spanId = randomBytes(8).toString('hex');
  const traceId = opts.traceId;
  const attrs: Record<string, string | number | boolean | undefined> = { ...attributes };
  const finish = (
    status: 'ok' | 'error',
    extra?: Record<string, string | number | boolean | undefined>,
    err?: unknown,
  ) => {
    Object.assign(attrs, extra ?? {});
    exportSpan({
      name,
      traceId,
      spanId,
      parentSpanId: opts.parentSpanId,
      startTimeMs: startedAt,
      endTimeMs: Date.now(),
      attributes: attrs,
      status,
      errorMessage: status === 'error' ? (err instanceof Error ? err.message : String(err ?? 'error')) : undefined,
    });
  };
  return {
    set: (extra) => Object.assign(attrs, extra),
    end: (extra) => finish('ok', extra),
    fail: (err, extra) => finish('error', extra, err),
  };
}

export async function withSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean | undefined>,
  fn: () => Promise<T>,
  opts: { traceId?: string } = {},
): Promise<T> {
  const span = startSpan(name, attributes, opts);
  try {
    const result = await fn();
    span.end();
    return result;
  } catch (err) {
    span.fail(err);
    throw err;
  }
}
