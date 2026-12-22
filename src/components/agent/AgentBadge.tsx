'use client';

import type { ReactNode } from 'react';
import type { AgentId } from '@/lib/types';
import { agentMeta } from '@/lib/view/agents';
import { cn } from '@/lib/client-utils';
import { AgentAvatar, type AgentAvatarState } from './AgentAvatar';

/** 「头像 + 名字 + 角色」的身份行（卡片头部 / 思考态共用） */
export function AgentBadge({
  agent,
  state = 'idle',
  sub,
  size = 24,
  right,
  className,
}: {
  agent: AgentId;
  state?: AgentAvatarState;
  sub?: ReactNode;
  size?: number;
  right?: ReactNode;
  className?: string;
}) {
  const meta = agentMeta(agent);
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2', className)}>
      <AgentAvatar agent={agent} state={state} size={size} />
      <span className="min-w-0 truncate text-xs font-semibold text-ink">{meta.name}</span>
      <span className="min-w-0 truncate text-[11px] text-dim">{sub ?? meta.role}</span>
      {right ? <span className="ml-auto shrink-0">{right}</span> : null}
    </span>
  );
}
