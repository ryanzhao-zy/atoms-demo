export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'AppError';
    this.status = status;
  }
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
