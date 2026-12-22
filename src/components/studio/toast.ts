'use client';

export type ToastKind = 'info' | 'success' | 'warn' | 'error';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

const EMPTY: readonly ToastItem[] = [];
let toasts: readonly ToastItem[] = EMPTY;
const listeners = new Set<() => void>();
let nextId = 1;

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* 订阅者异常不影响其它订阅者 */
    }
  }
}

export function pushToast(message: string, kind: ToastKind = 'info', durationMs?: number): number {
  const id = nextId++;
  // 最多同时保留 3 条：新 toast 顶掉最旧的
  toasts = [...toasts.slice(-2), { id, kind, message }];
  emit();
  const duration = durationMs ?? (kind === 'error' ? 4200 : 2400);
  window.setTimeout(() => dismissToast(id), duration);
  return id;
}

export function dismissToast(id: number): void {
  const next = toasts.filter((t) => t.id !== id);
  if (next.length === toasts.length) return;
  toasts = next.length > 0 ? next : EMPTY;
  emit();
}

export function subscribeToasts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getToasts(): readonly ToastItem[] {
  return toasts;
}

export function getServerToasts(): readonly ToastItem[] {
  return EMPTY;
}

export const toast = {
  info: (message: string) => pushToast(message, 'info'),
  success: (message: string) => pushToast(message, 'success'),
  warn: (message: string) => pushToast(message, 'warn'),
  error: (message: string) => pushToast(message, 'error'),
};
