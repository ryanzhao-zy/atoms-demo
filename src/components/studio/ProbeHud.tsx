'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, HeartPulse, ScanLine, X } from 'lucide-react';
import type { VerifyIssue } from '@/lib/types';
import type { ProbeHudPhase } from '@/lib/view/workspace';
import { cn } from '@/lib/client-utils';

const RING_R = 21;
const RING_C = 2 * Math.PI * RING_R;

/**
 * 运行时自检 HUD（覆盖在预览舞台左下角，不遮挡预览交互）：
 * - checking：雷达 + 按真实 windowMs 的倒计时环；
 * - ok：勾选 + 1.2s 自动隐藏；
 * - failed / blocked：展示真实探测问题列表 + 关闭按钮；
 * - healing：Healer 修复中提示（与对话流 HealCard 呼应）。
 */
export function ProbeHud({
  phase,
  issues,
  windowMs,
  recheck,
}: {
  phase: ProbeHudPhase | null;
  issues: VerifyIssue[];
  windowMs: number;
  recheck: boolean;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  // 自检倒计时：只在 checking 阶段按真实时间推进（父级每次探测用 key 重新挂载本组件）
  useEffect(() => {
    if (phase !== 'checking') return;
    const started = performance.now();
    setElapsedMs(0);
    const id = window.setInterval(() => setElapsedMs(performance.now() - started), 100);
    return () => window.clearInterval(id);
  }, [phase]);

  useEffect(() => {
    if (phase !== 'ok') return;
    const timer = window.setTimeout(() => setDismissed(true), 1200);
    return () => window.clearTimeout(timer);
  }, [phase]);

  if (!phase || dismissed) return null;

  const progress = Math.min(1, Math.max(0, elapsedMs / Math.max(1, windowMs)));
  const remaining = Math.max(0, windowMs - elapsedMs);
  const failed = phase === 'failed' || phase === 'blocked';

  return (
    <div
      data-testid="probe-hud"
      data-phase={phase}
      className={cn(
        'pointer-events-none absolute bottom-3 left-3 z-20 w-[min(300px,calc(100%-24px))] rounded-2xl border bg-panel/95 p-3 text-ink shadow-[var(--shadow-pop)] backdrop-blur-md',
        phase === 'ok'
          ? 'border-ok/35'
          : failed
            ? 'border-err/35'
            : phase === 'healing'
              ? 'border-ok/30'
              : 'border-line-2',
      )}
    >
      <div className="flex items-start gap-2.5">
        {phase === 'checking' ? (
          <span className="relative grid size-12 shrink-0 place-items-center">
            <svg viewBox="0 0 48 48" className="absolute inset-0 h-full w-full" fill="none" aria-hidden="true">
              <circle cx="24" cy="24" r={RING_R} stroke="#1e1e29" strokeWidth="3" />
              <circle
                cx="24"
                cy="24"
                r={RING_R}
                stroke={recheck ? '#34d399' : '#22d3ee'}
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={RING_C}
                strokeDashoffset={RING_C * (1 - progress)}
                transform="rotate(-90 24 24)"
              />
            </svg>
            <span className="relative grid size-[30px] place-items-center overflow-hidden rounded-full bg-panel-2">
              <span
                className={cn('motion-radar-sweep absolute inset-0', recheck && 'opacity-70 grayscale')}
                aria-hidden="true"
              />
              <ScanLine className="relative size-3.5 text-accent-2" aria-hidden="true" />
            </span>
          </span>
        ) : (
          <span
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-full',
              phase === 'ok' ? 'bg-ok/15 text-ok' : failed ? 'bg-err/15 text-err' : 'bg-ok/15 text-ok',
            )}
          >
            {phase === 'ok' ? (
              <CheckCircle2 className="size-5" />
            ) : failed ? (
              <CircleAlert className="size-5" />
            ) : (
              <HeartPulse className="size-5" />
            )}
          </span>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-semibold text-ink">
              {phase === 'checking'
                ? '运行时自检'
                : phase === 'ok'
                  ? '自检通过'
                  : phase === 'failed'
                    ? `发现 ${Math.max(1, issues.length)} 个运行时错误`
                    : phase === 'blocked'
                      ? '自检未通过'
                      : 'Healer 正在修复…'}
            </span>
            <span className="ml-auto font-mono text-[10px] text-dim">
              {phase === 'checking' ? `${(remaining / 1000).toFixed(1)}s` : '2.5s'}
            </span>
            {failed && (
              <button
                type="button"
                aria-label="关闭自检提示"
                onClick={() => setDismissed(true)}
                className="pointer-events-auto grid size-5 shrink-0 place-items-center rounded-full text-dim transition hover:bg-panel-3 hover:text-ink"
              >
                <X className="size-3" />
              </button>
            )}
          </div>
          <p className="mt-0.5 text-[11px] leading-4 text-dim">
            {phase === 'checking'
              ? recheck
                ? 'Healer 已修复，重新在真实浏览器里试跑 2.5 秒…'
                : '在真实浏览器里试跑 2.5 秒，捕获运行时错误…'
              : phase === 'ok'
                ? recheck
                  ? '修复后的版本在真实环境里跑通了'
                  : '隔离沙箱里没有运行时错误'
                : phase === 'failed'
                  ? '已自动交给 Healer 做最小修复…'
                  : phase === 'blocked'
                    ? '每版本最多自动修复 1 次；已保留可用版本'
                    : '根据运行时错误做最小修复，完成后会重新自检…'}
          </p>
          {failed && issues.length > 0 && (
            <ul className="mt-1.5 space-y-0.5">
              {issues.slice(0, 3).map((issue, index) => (
                <li
                  key={`${issue.code}-${index}`}
                  className="truncate font-mono text-[10px] leading-4 text-err/90"
                  title={issue.message}
                >
                  · {issue.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
