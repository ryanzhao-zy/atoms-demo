'use client';

import { cn } from '@/lib/client-utils';

export type AgentCoreState = 'idle' | 'thinking' | 'done' | 'error';

/**
 * Nucleus Core：品牌思考标识（中心核心 + 椭圆轨道弧）。
 * thinking 时轨道点旋转（0.8s linear）+ 核心呼吸；done / error 换状态色与符号。
 * 纯 SVG + CSS，无运行时依赖；reduced-motion 下由全局 CSS 压成瞬时。
 */
export function AgentCore({
  state = 'idle',
  color = '#8b6cff',
  size = 28,
  className,
}: {
  state?: AgentCoreState;
  color?: string;
  size?: number;
  className?: string;
}) {
  const thinking = state === 'thinking';
  const ring = state === 'done' ? '#34d399' : state === 'error' ? '#f87171' : color;
  return (
    <span
      className={cn('relative inline-grid shrink-0 place-items-center rounded-full', className)}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" className="h-full w-full" fill="none">
        <ellipse
          cx="16"
          cy="16"
          rx="12.5"
          ry="5.5"
          transform="rotate(-24 16 16)"
          stroke={ring}
          strokeOpacity="0.55"
          strokeWidth="1.2"
        />
        <g className={thinking ? 'motion-orbit' : undefined} style={{ transformOrigin: '16px 16px' }}>
          <circle cx="26" cy="11.5" r="1.7" fill={ring} />
        </g>
        <circle
          cx="16"
          cy="16"
          r={state === 'done' ? 5.4 : 4}
          fill={ring}
          className={thinking ? 'motion-core-pulse' : undefined}
        />
        {state === 'done' && (
          <path
            d="M13.2 16.3l1.9 1.9 3.8-4"
            stroke="#07070a"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {state === 'error' && <path d="M14 16h4" stroke="#07070a" strokeWidth="1.7" strokeLinecap="round" />}
      </svg>
    </span>
  );
}
