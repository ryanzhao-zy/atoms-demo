'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, CircleAlert, Info, TriangleAlert, X } from 'lucide-react';
import { dismissToast, getServerToasts, getToasts, subscribeToasts, type ToastKind } from './toast';

const TONE: Record<ToastKind, { cls: string; icon: typeof Info }> = {
  info: { cls: 'border-line-2 text-muted', icon: Info },
  success: { cls: 'border-ok/40 text-ok', icon: CheckCircle2 },
  warn: { cls: 'border-warn/40 text-warn', icon: TriangleAlert },
  error: { cls: 'border-err/40 text-err', icon: CircleAlert },
};

/** 全局 Toast 视口（挂载在根布局）：最多 3 条、自动消失、aria-live polite、不阻挡点击 */
export function ToastViewport() {
  const [mounted, setMounted] = useState(false);
  const toasts = useSyncExternalStore(subscribeToasts, getToasts, getServerToasts);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) return null;

  const content = (
    <div
      aria-live="polite"
      aria-atomic="false"
      data-testid="toast-viewport"
      className="pointer-events-none fixed inset-x-0 bottom-5 z-[60] flex flex-col items-center gap-2 px-4 sm:bottom-6"
    >
      {toasts.map((item) => {
        const tone = TONE[item.kind];
        const Icon = tone.icon;
        return (
          <div
            key={item.id}
            role="status"
            className={`motion-toast-in pointer-events-auto flex max-w-[min(92vw,420px)] items-center gap-2 rounded-full border bg-panel/95 py-2 pr-1.5 pl-3 text-xs shadow-[var(--shadow-pop)] backdrop-blur ${tone.cls}`}
          >
            <Icon className="size-3.5 shrink-0" />
            <span className="min-w-0 text-ink">{item.message}</span>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => dismissToast(item.id)}
              className="grid size-5 shrink-0 place-items-center rounded-full text-dim transition hover:bg-panel-3 hover:text-ink"
            >
              <X className="size-3" />
            </button>
          </div>
        );
      })}
    </div>
  );

  return createPortal(content, document.body);
}
