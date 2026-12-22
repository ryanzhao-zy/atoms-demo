'use client';

import { CheckCircle2, CircleAlert, GitCompareArrows } from 'lucide-react';
import type { VerifyIssue } from '@/lib/types';
import { AgentBadge } from '@/components/agent/AgentBadge';
import { cn } from '@/lib/client-utils';

export type HealPhase = 'healing' | 'rechecking' | 'healed' | 'blocked';

const PHASE_COPY: Record<HealPhase, { chip: string; title: string; subtitle: string }> = {
  healing: {
    chip: '修复中',
    title: '别担心，我来修…',
    subtitle: '正在根据运行时错误做最小修复，完成后会重新自检。',
  },
  rechecking: {
    chip: '重新自检中',
    title: '已修复，正在重新自检…',
    subtitle: 'Healer 生成的新版本会再跑一次 2.5 秒真实环境试跑。',
  },
  healed: {
    chip: '已修复',
    title: '已修复 · 问题已解决',
    subtitle: '修复后的版本通过了运行时自检。',
  },
  blocked: {
    chip: '自检未通过',
    title: '自检未通过，未能自动修复',
    subtitle: '每版本最多自动修复 1 次；已保留可用版本，可以回滚或继续在下方描述修改。',
  },
};

/** Healer 自愈叙事卡：修复中 → 重新自检 → 已修复 / 熔断收口 */
export function HealCard({
  phase,
  issues,
  elapsedMs,
  onOpenDiff,
}: {
  phase: HealPhase;
  issues: VerifyIssue[];
  elapsedMs?: number;
  onOpenDiff?: () => void;
}) {
  const copy = PHASE_COPY[phase];
  const avatarState = phase === 'healed' ? 'done' : phase === 'blocked' ? 'error' : 'thinking';
  const chipTone =
    phase === 'healed'
      ? 'border-ok/35 bg-ok/10 text-ok'
      : phase === 'blocked'
        ? 'border-err/35 bg-err/10 text-err'
        : 'border-ok/25 bg-ok/10 text-ok';

  return (
    <div
      data-testid="heal-card"
      data-phase={phase}
      className={cn(
        'motion-msg-in rounded-2xl border bg-panel p-3.5 shadow-[var(--shadow-card)]',
        phase === 'healed' ? 'border-ok/30' : phase === 'blocked' ? 'border-err/25' : 'border-ok/20',
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <AgentBadge agent="healer" state={avatarState} size={22} sub="自动修复" />
        <span className={cn('ml-auto shrink-0 rounded-full border px-2 py-px text-[10px] font-medium', chipTone)}>
          {copy.chip}
        </span>
        {elapsedMs != null && elapsedMs > 0 && (phase === 'healing' || phase === 'rechecking') && (
          <span className="shrink-0 font-mono text-[10px] text-dim">{(elapsedMs / 1000).toFixed(1)}s</span>
        )}
      </div>

      <div className="mt-2 text-[13px] font-medium leading-snug text-ink">{copy.title}</div>
      <div className="mt-0.5 text-[11px] leading-4 text-muted">{copy.subtitle}</div>

      {phase === 'healed' && onOpenDiff && (
        <button
          type="button"
          onClick={onOpenDiff}
          className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-ok/30 bg-ok/10 px-2.5 py-1 text-[11px] font-medium text-ok transition hover:bg-ok/20"
        >
          <GitCompareArrows className="size-3.5" />
          查看修复明细
        </button>
      )}

      {issues.length > 0 && (
        <div className="mt-2 rounded-xl border border-line bg-bg/60 p-2">
          <div className="mb-1 flex items-center gap-1.5 text-[10px] text-dim">
            {phase === 'healed' ? (
              <CheckCircle2 className="size-3 text-ok" />
            ) : phase === 'blocked' ? (
              <CircleAlert className="size-3 text-err" />
            ) : (
              <CircleAlert className="size-3 text-warn" />
            )}
            <span>{phase === 'healed' ? '已修复的问题' : '发现的问题'}</span>
          </div>
          <ul className="space-y-0.5">
            {issues.slice(0, 3).map((issue, index) => (
              <li
                key={`${issue.code}-${index}`}
                className="truncate font-mono text-[10px] leading-4 text-muted"
                title={issue.message}
              >
                · {issue.message}
              </li>
            ))}
            {issues.length > 3 && <li className="text-[10px] text-dim">还有 {issues.length - 3} 条未展示…</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
