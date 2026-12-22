'use client';

import { Check, Sparkles } from 'lucide-react';
import type { AgentId, Plan, TriageResult } from '@/lib/types';
import { agentMeta } from '@/lib/view/agents';
import { deriveLaunchSteps } from '@/lib/view/stageRail';
import { AgentAvatar } from '@/components/agent/AgentAvatar';
import { AgentBadge } from '@/components/agent/AgentBadge';
import { AgentCore } from '@/components/agent/AgentCore';
import { BuildSketch } from './BuildSketch';
import { cn } from '@/lib/client-utils';

export interface LaunchActiveState {
  stages: { agent: AgentId; label: string; status: 'run' | 'done' }[];
  triage: TriageResult | null;
  plan: Plan | null;
  text: string;
}

/**
 * 首页 LaunchSequence：提交后原地展开的「发射序列」。
 * - 轨道节点随 triage / stage / plan 推进（纯函数 deriveLaunchSteps）；
 * - 分诊角色卡错峰弹出 + 队长结论；
 * - 计划到达后展开迷你计划卡（review 随即进入工作台由用户确认）；
 * - fast 模式出现构建流时展示 BuildSketch（不展示 raw HTML）。
 */
export function LaunchSequence({
  active,
  mode,
  elapsedMs,
}: {
  active: LaunchActiveState | null;
  mode: 'review' | 'fast';
  elapsedMs: number;
}) {
  const triage = active?.triage ?? null;
  const stages = active?.stages ?? [];
  const plan = active?.plan ?? null;
  const steps = deriveLaunchSteps({ mode, triage, stages, hasPlan: Boolean(plan) });
  const running = steps.find((step) => step.status === 'running') ?? null;
  const currentAgent = running?.agent ?? null;

  const phaseText = !triage
    ? agentMeta('mike').thinking
    : running
      ? running.agent
        ? agentMeta(running.agent).thinking
        : running.id === 'approve'
          ? '计划已就绪，等你拍板…'
          : '准备进入自检…'
      : plan
        ? '方案已生成，正在进入工作台…'
        : '正在处理…';

  const doneAgents = new Set(stages.filter((s) => s.status === 'done').map((s) => s.agent));
  const runningAgents = new Set(stages.filter((s) => s.status === 'run').map((s) => s.agent));
  const building = Boolean(plan) && (runningAgents.has('alex') || doneAgents.has('alex') || Boolean(active?.text));

  return (
    <section
      data-testid="launch-sequence"
      className="motion-msg-in mt-5 overflow-hidden rounded-2xl border border-line bg-panel/90 p-4 shadow-[var(--shadow-card)] backdrop-blur"
    >
      <div className="flex items-center gap-2.5">
        <AgentCore state="thinking" color={currentAgent ? agentMeta(currentAgent).color : '#8b6cff'} size={22} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-ink">{plan?.title || '小队正在集合…'}</div>
          <div className="motion-shimmer-text truncate text-[11px]">{phaseText}</div>
        </div>
        <span className="shrink-0 font-mono text-xs text-dim">{(elapsedMs / 1000).toFixed(1)}s</span>
      </div>

      <ol className="mt-4 flex items-start gap-1 overflow-x-auto pb-1">
        {steps.map((step, index) => (
          <li key={step.id} className="flex min-w-0 flex-1 items-start">
            <div className="flex min-w-[64px] flex-1 flex-col items-center gap-1.5 text-center">
              <span className="relative flex size-8 items-center justify-center">
                {step.agent ? (
                  <span className={cn(step.status === 'pending' && 'opacity-40')}>
                    <AgentAvatar
                      agent={step.agent}
                      state={step.status === 'running' ? 'thinking' : step.status === 'done' ? 'done' : 'idle'}
                      size={28}
                    />
                  </span>
                ) : step.status === 'done' ? (
                  <span className="grid size-7 place-items-center rounded-full bg-ok/15 text-ok">
                    <Check className="size-3.5" />
                  </span>
                ) : (
                  <span className="grid size-7 place-items-center rounded-full border border-line-2 text-dim">
                    <span className="size-1.5 rounded-full bg-dim/70" />
                  </span>
                )}
              </span>
              <span
                className={cn(
                  'whitespace-nowrap text-[11px] leading-4',
                  step.status === 'running'
                    ? 'font-medium text-ink'
                    : step.status === 'done'
                      ? 'text-muted'
                      : 'text-dim',
                )}
              >
                {step.label}
              </span>
            </div>
            {index < steps.length - 1 && (
              <span
                className={cn('mt-4 h-px min-w-2 flex-1', step.status === 'done' ? 'bg-ok/50' : 'bg-line-2')}
                aria-hidden="true"
              />
            )}
          </li>
        ))}
      </ol>

      {!triage && (
        <div className="mt-3 flex items-center gap-2 text-[11px] text-muted">
          <AgentBadge agent="mike" state="thinking" size={20} sub="" />
          <span className="motion-shimmer-text">{agentMeta('mike').thinking}</span>
        </div>
      )}

      {triage && (
        <>
          <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
            {triage.roles.map((role) => {
              const activeState = runningAgents.has(role.id) ? 'thinking' : doneAgents.has(role.id) ? 'done' : 'idle';
              return (
                <div
                  key={role.id}
                  className="motion-milestone flex min-w-0 items-center gap-2 rounded-xl border border-line bg-bg/50 px-2.5 py-2"
                >
                  <AgentAvatar agent={role.id} state={activeState} size={22} />
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-medium text-ink">
                      {agentMeta(role.id).name} · {agentMeta(role.id).role}
                    </div>
                    <div className="truncate text-[10px] text-dim">{role.reason}</div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-2 text-[11px] leading-relaxed text-muted">
            <span className="text-ink">Mike 分诊：</span>
            {triage.summary}
            {triage.skipped.length > 0 && (
              <span className="text-dim">
                {' '}
                （跳过 {triage.skipped.map((s) => agentMeta(s.id).name).join('、')}：
                {triage.skipped.map((s) => s.reason).join('；')}）
              </span>
            )}
          </div>
        </>
      )}

      {plan && (
        <div className="motion-fade-up mt-3 rounded-xl border border-accent/25 bg-bg/50 p-3">
          <div className="flex items-center gap-1.5 text-[10px] font-medium tracking-[0.12em] text-dim uppercase">
            <Sparkles className="size-3 text-accent" />
            Emma · 产品方案
          </div>
          <div className="mt-1.5 text-sm font-semibold text-ink">{plan.title}</div>
          {plan.summary && <div className="mt-0.5 text-xs leading-relaxed text-muted">{plan.summary}</div>}
          {plan.features.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {plan.features.slice(0, 4).map((feature) => (
                <span key={feature} className="rounded-md bg-panel-2 px-2 py-0.5 text-[11px] text-muted">
                  {feature}
                </span>
              ))}
              {plan.features.length > 4 && (
                <span className="px-1 text-[11px] text-dim">+{plan.features.length - 4}</span>
              )}
            </div>
          )}
          {mode === 'review' && (
            <div className="mt-2 text-[11px] text-accent-2">计划已就绪，马上进入工作台由你确认…</div>
          )}
        </div>
      )}

      {building && (plan || active?.text) && (
        <BuildSketch
          agent="alex"
          kind="build"
          text={active?.text ?? ''}
          elapsedMs={elapsedMs}
          compact
          className="mt-3"
        />
      )}
    </section>
  );
}
