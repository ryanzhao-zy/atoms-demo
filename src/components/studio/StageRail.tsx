'use client';

import { useEffect, useState } from 'react';
import { Check, ChevronDown, Circle, CircleAlert, CircleCheck, X } from 'lucide-react';
import { currentStageStep, isStageFailed, isStageSettled, type StageStep } from '@/lib/view/stageRail';
import { agentMeta } from '@/lib/view/agents';
import { AgentCore } from '@/components/agent/AgentCore';
import { cn } from '@/lib/client-utils';

/**
 * 步骤胶囊（参考 StepsPanel）：预览舞台顶部中央 286×44；
 * 生成中默认收起，点击展开时间线；完成后 5s 自动收起消失（期间可手动关闭）。
 */
export function StageRail({
  steps,
  visible,
  onDismiss,
}: {
  steps: StageStep[];
  visible: boolean;
  onDismiss: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const current = currentStageStep(steps);
  const settled = isStageSettled(steps);
  const failed = isStageFailed(steps);
  const started = steps.some((s) => s.status !== 'pending');
  const doneCount = steps.filter((s) => s.status === 'done').length;
  const dismissible = settled || failed;

  // 完成后 5s 自动收起；用户展开查看时暂停计时，收起后重新计时
  useEffect(() => {
    if (!visible || !settled || expanded) return;
    const timer = window.setTimeout(() => onDismiss(), 5000);
    return () => window.clearTimeout(timer);
  }, [visible, settled, expanded, onDismiss]);

  if (!visible || !current || !started) return null;

  const accent = current.agent ? agentMeta(current.agent).color : current.status === 'failed' ? '#f87171' : '#8b6cff';

  return (
    <div className="pointer-events-none absolute top-3 left-1/2 z-20 flex w-[calc(100%-16px)] max-w-[286px] -translate-x-1/2 justify-center">
      <div
        data-testid="stage-rail"
        data-state={current.status}
        data-step={current.id}
        className={cn(
          'pointer-events-auto w-[286px] overflow-hidden border border-line-2/80 bg-panel/90 text-ink shadow-[var(--shadow-pop)] backdrop-blur-md',
          expanded ? 'rounded-[20px]' : 'rounded-[22px]',
        )}
      >
        <div className="flex h-11 items-center">
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            aria-label="查看运行步骤"
            title="运行步骤"
            className={cn(
              'flex h-11 min-w-0 flex-1 items-center justify-between pl-3.5 text-left',
              dismissible ? 'pr-1' : 'pr-3.5',
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="flex size-5 shrink-0 items-center justify-center">
                {current.status === 'running' ? (
                  <AgentCore state="thinking" color={accent} size={18} />
                ) : current.status === 'failed' ? (
                  <CircleAlert className="size-4 text-err" />
                ) : current.status === 'done' ? (
                  <CircleCheck className="size-4 text-ok" strokeWidth={1.75} />
                ) : (
                  <Circle className="size-4 text-dim" />
                )}
              </span>
              <span className="truncate text-[13px] font-medium leading-5 text-ink">{current.label}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <span className={cn('whitespace-nowrap text-[11px] leading-5', failed ? 'text-err' : 'text-dim')}>
                {settled ? '已完成' : failed ? '已中断' : `${doneCount}/${steps.length}`}
              </span>
              {!dismissible && (
                <span className="flex size-5 shrink-0 items-center justify-center">
                  <ChevronDown
                    className={cn('size-3.5 text-dim transition-transform duration-200', expanded && 'rotate-180')}
                  />
                </span>
              )}
            </span>
          </button>
          {dismissible && (
            <button
              type="button"
              onClick={onDismiss}
              title="关闭运行步骤"
              aria-label="关闭运行步骤"
              className="mr-2 grid size-6 shrink-0 place-items-center rounded-md text-dim transition-colors hover:bg-panel-3 hover:text-ink"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>

        <div className="stage-rail-body" data-open={expanded ? 'true' : 'false'} aria-hidden={!expanded}>
          <div>
            <div className="mx-3 h-px bg-line" aria-hidden="true" />
            <div className="px-3.5 py-3">
              {steps.map((step, index) => {
                const subtitle =
                  step.status === 'running' ? step.activity : step.status === 'failed' ? '中断 / 失败' : step.hint;
                return (
                  <div key={step.id} className="flex items-stretch gap-2.5" data-step-status={step.status}>
                    <div className="flex w-4 shrink-0 flex-col items-center">
                      <span className="flex h-4 items-center justify-center">
                        {step.status === 'running' ? (
                          <AgentCore
                            state="thinking"
                            color={step.agent ? agentMeta(step.agent).color : '#8b6cff'}
                            size={15}
                          />
                        ) : step.status === 'done' ? (
                          <Check className="size-3.5 text-ok" strokeWidth={2.2} />
                        ) : step.status === 'failed' ? (
                          <CircleAlert className="size-3.5 text-err" />
                        ) : (
                          <Circle className="size-3 text-dim/70" />
                        )}
                      </span>
                      {index < steps.length - 1 && <span className="my-1 w-px flex-1 bg-line" aria-hidden="true" />}
                    </div>
                    <div className={cn('min-w-0 flex-1', index < steps.length - 1 && 'pb-3.5')}>
                      <p
                        className={cn(
                          'truncate text-xs leading-4',
                          step.status === 'running'
                            ? 'font-medium text-ink'
                            : step.status === 'failed'
                              ? 'text-err'
                              : step.status === 'pending'
                                ? 'text-dim'
                                : 'text-muted',
                        )}
                      >
                        {step.label}
                      </p>
                      {subtitle && (
                        <p className="mt-0.5 truncate text-[11px] leading-4 text-dim">
                          {step.status === 'running' && step.activity ? (
                            <span className="motion-shimmer-text">{subtitle}</span>
                          ) : (
                            subtitle
                          )}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
