'use client';

import { Bot, Boxes, Check, ClipboardList, Code2, HeartPulse, Radar, type LucideIcon } from 'lucide-react';
import type { AgentId } from '@/lib/types';
import { agentMeta } from '@/lib/view/agents';
import { cn } from '@/lib/client-utils';

const ICONS: Record<AgentId, LucideIcon> = {
  mike: Radar,
  emma: ClipboardList,
  bob: Boxes,
  alex: Code2,
  editor: Code2,
  healer: HeartPulse,
  judge: Bot,
  iris: Bot,
  sarah: Bot,
  adrian: Bot,
  david: Bot,
};

export type AgentAvatarState = 'idle' | 'thinking' | 'done' | 'error';

/**
 * 角色头像：渐变底 + 角色图标；thinking 时外圈轨道弧旋转；done 叠绿色小勾。
 * 角色身份必须同时有名字文字（AgentBadge），不只靠颜色。
 */
export function AgentAvatar({
  agent,
  state = 'idle',
  size = 28,
  className,
}: {
  agent: AgentId;
  state?: AgentAvatarState;
  size?: number;
  className?: string;
}) {
  const meta = agentMeta(agent);
  const Icon = ICONS[agent] ?? Bot;
  const iconSize = Math.round(size * 0.5);
  return (
    <span
      className={cn('relative grid shrink-0 place-items-center rounded-full text-white shadow-sm', className)}
      style={{ width: size, height: size, background: meta.gradient }}
      aria-hidden="true"
    >
      <Icon style={{ width: iconSize, height: iconSize }} strokeWidth={2} />
      {state === 'thinking' && (
        <span
          className="motion-orbit-ring absolute -inset-[2px] rounded-full border-2 border-transparent"
          style={{ borderTopColor: meta.color, borderRightColor: `${meta.color}55` }}
        />
      )}
      {state === 'done' && (
        <span className="absolute -right-0.5 -bottom-0.5 grid size-3 place-items-center rounded-full bg-ok text-bg ring-2 ring-panel">
          <Check className="size-2" strokeWidth={3.2} />
        </span>
      )}
      {state === 'error' && <span className="absolute -inset-[2px] rounded-full border-2 border-err/70" />}
    </span>
  );
}
