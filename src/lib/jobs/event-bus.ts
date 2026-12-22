/**
 * 进程内事件唤醒（仅用于低延迟唤醒同进程的 SSE 订阅者；
 * 跨实例 / 跨进程由订阅循环轮询 DB 兜底，保证最终一致）。
 */
type Waiter = () => void;

const g = globalThis as unknown as { __nucleusRunEventWaiters?: Map<string, Set<Waiter>> };

function waiters(): Map<string, Set<Waiter>> {
  if (!g.__nucleusRunEventWaiters) g.__nucleusRunEventWaiters = new Map();
  return g.__nucleusRunEventWaiters;
}

export function notifyRunEvent(projectId: string): void {
  const set = waiters().get(projectId);
  if (!set || set.size === 0) return;
  const list = [...set];
  set.clear();
  for (const wake of list) {
    try {
      wake();
    } catch {
      /* ignore */
    }
  }
}

export function waitForRunEvent(projectId: string, timeoutMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      waiters().get(projectId)?.delete(finish);
      resolve();
    };
    const set = waiters().get(projectId) ?? new Set<Waiter>();
    if (!waiters().has(projectId)) waiters().set(projectId, set);
    set.add(finish);
    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();
    signal?.addEventListener('abort', finish, { once: true });
  });
}
