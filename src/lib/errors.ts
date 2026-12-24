import type { ErrorCode } from './types.ts';

const HTTP_STATUS: Partial<Record<ErrorCode, number>> = {
  INVALID_ARGUMENT: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  STATE_CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 409,
  CONFIRM_EXPIRED: 409,
  QUOTA_EXCEEDED: 422,
  INSUFFICIENT_CREDITS: 402,
  RATE_LIMITED: 429,
  HEAL_BUDGET_EXHAUSTED: 409,
  VERIFY_REQUIRED: 409,
  VALIDATION_FAILED: 422,
  RETRY_EXHAUSTED: 422,
  INTERNAL: 500,
};

const RETRYABLE: Partial<Record<ErrorCode, boolean>> = {
  RATE_LIMITED: true,
  LLM_RATE_LIMIT: true,
  LLM_TIMEOUT: true,
  // RETRY_EXHAUSTED 表示产物校验重试耗尽：客户端不自动重发，但用户可经 POST /api/projects/:id/retry 显式重试（ADR-002 §3.7）
  RETRY_EXHAUSTED: true,
};

export function httpStatusFor(code: ErrorCode): number {
  return HTTP_STATUS[code] ?? 500;
}

export function isRetryable(code: ErrorCode): boolean {
  return RETRYABLE[code] ?? false;
}

export class AppError extends Error {
  code: ErrorCode;
  status: number;
  retryable: boolean;
  constructor(message: string, code: ErrorCode = 'INTERNAL', opts?: { status?: number; retryable?: boolean }) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = opts?.status ?? httpStatusFor(code);
    this.retryable = opts?.retryable ?? isRetryable(code);
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

export function toErrorCode(err: unknown): ErrorCode {
  if (err instanceof AppError) return err.code;
  if (err instanceof Error) {
    if (err.name === 'AbortError') return 'CANCELLED';
    if (err.name === 'TimeoutError') return 'LLM_TIMEOUT';
  }
  return 'INTERNAL';
}

export function toErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError') return '请求已取消';
    if (err.name === 'TimeoutError') return '模型响应超时，请重试';
    return err.message || '未知错误';
  }
  if (typeof err === 'string') return err;
  return '未知错误';
}

export function truncate(text: string, max: number): string {
  const t = text.trim().replace(/\s+/g, ' ');
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

// ─── HTTP 错误信封（ADR-002）─────────────────────────────────────────────────

export interface ErrorEnvelopeBody {
  error: {
    code: ErrorCode;
    message: string;
    retryable: boolean;
    traceId: string;
  };
}

export function errorEnvelope(
  code: ErrorCode,
  message: string,
  traceId: string,
  retryable?: boolean,
): ErrorEnvelopeBody {
  return { error: { code, message, retryable: retryable ?? isRetryable(code), traceId } };
}

export function jsonError(
  code: ErrorCode,
  message: string,
  opts?: { traceId?: string; status?: number; headers?: Record<string, string> },
): Response {
  const status = opts?.status ?? httpStatusFor(code);
  return Response.json(errorEnvelope(code, message, opts?.traceId ?? crypto.randomUUID(), isRetryable(code)), {
    status,
    headers: opts?.headers,
  });
}

export function errorResponseFrom(err: unknown, traceId?: string): Response {
  const code = toErrorCode(err);
  const message = toErrorMessage(err);
  const status = err instanceof AppError ? err.status : httpStatusFor(code);
  const headers: Record<string, string> = {};
  if (code === 'RATE_LIMITED') headers['Retry-After'] = '60';
  return Response.json(errorEnvelope(code, message, traceId ?? crypto.randomUUID(), isRetryable(code)), {
    status,
    headers,
  });
}
