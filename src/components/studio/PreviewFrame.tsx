'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { CircleAlert } from 'lucide-react';
import type { ProjectStatus } from '@/lib/types';
import { AgentCore } from '@/components/agent/AgentCore';
import { Starfield } from '@/components/motion/Starfield';
import { useReducedMotion } from '@/components/motion/useReducedMotion';
import { cn } from '@/lib/client-utils';

/**
 * 预览舞台：设备框平滑过渡 + 新版本揭晓遮罩 + 空态。
 * - 同一 DOM 位置渲染 iframe（桌面 / 手机切换只改 class，不重挂载）；
 * - 揭晓只做外框遮罩 / 扫描线（第二 origin + sandbox：宿主读不到 iframe 内部）；
 * - 揭晓只在本轮新版本产生时触发（由 revealTick 驱动）；reduced-motion 跳过。
 */
export function PreviewFrame({
  iframeUrl,
  device,
  revealTick,
  versionLabel,
  status,
  awaitingApproval,
  children,
}: {
  iframeUrl: string | null;
  device: 'desktop' | 'mobile';
  revealTick: number | null;
  versionLabel: string | null;
  status: ProjectStatus;
  awaitingApproval: boolean;
  children?: ReactNode;
}) {
  const reduced = useReducedMotion();
  const [revealing, setRevealing] = useState(false);
  const [transitionsReady, setTransitionsReady] = useState(false);

  // 预览 iframe 首次出现后的下一帧才启用尺寸过渡：避免首屏布局稳定前的尺寸过渡被计入 CLS
  useEffect(() => {
    if (!iframeUrl) {
      setTransitionsReady(false);
      return;
    }
    const raf = requestAnimationFrame(() => setTransitionsReady(true));
    return () => cancelAnimationFrame(raf);
  }, [iframeUrl]);

  // 由 revealTick 变化触发揭晓（reduced-motion 跳过）
  useEffect(() => {
    if (revealTick == null || reduced) return;
    setRevealing(true);
    const timer = window.setTimeout(() => setRevealing(false), 540);
    return () => window.clearTimeout(timer);
  }, [revealTick, reduced]);

  return (
    <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3 lg:p-4">
      <div className="pointer-events-none absolute inset-0 bg-dots opacity-25" />
      <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-60 [mask-image:radial-gradient(ellipse_at_50%_42%,black_18%,transparent_70%)]">
        <Starfield className="h-full w-full" count={80} opacity={0.35} />
      </div>

      {iframeUrl ? (
        <div
          data-device={device}
          data-testid="preview-frame"
          className={cn(
            'relative overflow-hidden bg-white shadow-[var(--shadow-pop)]',
            transitionsReady &&
              'transition-[width,max-width,height,border-radius,border-width] duration-300 ease-[var(--ease-out-expo)]',
            device === 'desktop'
              ? 'h-full w-full rounded-2xl border border-line-2'
              : 'h-full max-h-[780px] w-[min(100%,390px)] rounded-[30px] border-[6px] border-[#1b1b25]',
          )}
        >
          <iframe
            key={iframeUrl}
            src={iframeUrl}
            title="应用预览"
            className="h-full w-full border-0 bg-white"
            sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
            referrerPolicy="no-referrer"
          />
          {revealing && (
            <div
              data-testid="preview-reveal"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-[inherit]"
            >
              <div className="motion-reveal-veil absolute inset-0 bg-[radial-gradient(60%_55%_at_50%_45%,rgba(139,108,255,0.14)_0%,rgba(7,7,10,0.78)_100%)]" />
              <div className="motion-scan-line" />
              <div className="absolute inset-x-0 bottom-4 flex justify-center">
                <span className="motion-pop inline-flex items-center gap-1.5 rounded-full border border-accent/40 bg-panel/95 px-3 py-1 text-[11px] text-ink shadow-xl backdrop-blur">
                  <span className="size-1.5 rounded-full bg-ok" />
                  {versionLabel ? `${versionLabel} 已就绪` : '新版本已就绪'}
                </span>
              </div>
              <span className="absolute top-3 left-3 size-3 border-t border-l border-accent-2/70" />
              <span className="absolute top-3 right-3 size-3 border-t border-r border-accent-2/70" />
              <span className="absolute bottom-3 left-3 size-3 border-b border-l border-accent-2/70" />
              <span className="absolute right-3 bottom-3 size-3 border-r border-b border-accent-2/70" />
            </div>
          )}
        </div>
      ) : (
        <div
          data-testid="preview-empty"
          data-device={device}
          className={cn(
            'relative flex flex-col items-center justify-center gap-2.5 bg-panel px-6 text-center text-sm text-muted',
            device === 'desktop'
              ? 'h-full w-full rounded-2xl border border-line-2'
              : 'h-full max-h-[780px] w-[min(100%,390px)] rounded-[30px] border-[6px] border-[#1b1b25]',
          )}
        >
          {status === 'error' ? (
            <>
              <CircleAlert className="size-6 text-err" />
              <span>没有可预览的版本</span>
              <Link
                href="/"
                className="rounded-lg border border-line-2 bg-panel-2 px-3 py-1.5 text-xs text-ink transition hover:bg-panel-3"
              >
                返回首页重新尝试
              </Link>
            </>
          ) : (
            <>
              <AgentCore state="thinking" color="#8b6cff" size={28} />
              <span>
                {awaitingApproval
                  ? '等待你确认计划…'
                  : status === 'building'
                    ? 'Alex 正在搭建，完成后会自动出现在这里…'
                    : '应用生成中，完成后会自动出现在这里…'}
              </span>
            </>
          )}
        </div>
      )}

      {children}
    </div>
  );
}
