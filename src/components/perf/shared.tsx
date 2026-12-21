'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PerfEvent } from '@/lib/perf/types';
import { formatMs, formatTime } from '@/lib/perf/metrics';
import { cn, copyToClipboard } from '@/lib/client-utils';

export function Section({
  title,
  children,
  right,
}: {
  title: string;
  children: ReactNode;
  right?: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-line bg-panel-2/60 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-dim">{title}</div>
        {right}
      </div>
      <div className="mt-2">{children}</div>
    </section>
  );
}

export function Fact({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] text-dim">{label}</dt>
      <dd className={cn('truncate font-mono text-[11px] text-ink', tone)} title={value}>
        {value}
      </dd>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-[11px] leading-5 text-dim">{children}</p>;
}

/** 预算条：value 相对 60fps 单帧预算（16.67ms）的占用率，>100% 变色 */
export function BudgetRow({
  label,
  value,
  budgetPct,
  budgetLabel = '60fps 预算',
}: {
  label: string;
  value: number | null;
  budgetPct: number | null;
  budgetLabel?: string;
}) {
  if (value == null || budgetPct == null || !Number.isFinite(value) || !Number.isFinite(budgetPct)) {
    return (
      <div className="text-[11px]">
        <div className="flex items-center justify-between">
          <span className="text-muted">{label}</span>
          <span className="font-mono text-dim">不可用</span>
        </div>
      </div>
    );
  }
  const pct = Math.max(0, Math.min(100, budgetPct));
  // rAF 帧间隔的硬件下限就是 60Hz（16.67ms），约 100% 即满帧；明显超出才视为掉帧
  const color = budgetPct > 150 ? 'bg-err' : budgetPct > 115 ? 'bg-warn' : 'bg-ok';
  return (
    <div className="text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted">{label}</span>
        <span className="font-mono text-ink">{formatMs(value)}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded bg-panel-3">
        <div className={cn('h-full rounded', color)} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-0.5 text-right font-mono text-[10px] text-dim">
        {budgetLabel} {budgetPct.toFixed(0)}%
      </div>
    </div>
  );
}

function eventDetail(event: PerfEvent): string {
  const data = event.data;
  if (!data) return '';
  if (typeof data.url === 'string') {
    const method = typeof data.method === 'string' ? `${data.method} ` : '';
    const status = typeof data.status === 'number' ? ` → ${data.status}` : '';
    return `${method}${data.url}${status}`;
  }
  if (typeof data.message === 'string') return data.message;
  if (typeof data.event === 'string') return data.event;
  if (typeof data.path === 'string' && event.channel === 'preview') return data.path;
  if (typeof data.name === 'string' && event.channel === 'perf') return data.name;
  const pairs = Object.entries(data)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    .slice(0, 3)
    .map(([key, value]) => `${key}=${String(value)}`);
  return pairs.join(' ');
}

export function EventRow({ event }: { event: PerfEvent }) {
  const statusTone =
    event.status === 'error'
      ? 'text-err'
      : event.status === 'ok'
        ? 'text-ok'
        : event.status === 'start'
          ? 'text-warn'
          : 'text-muted';
  const detail = eventDetail(event);
  return (
    <div
      className="flex items-start gap-2 rounded px-1 py-0.5 font-mono text-[10px] leading-4 hover:bg-panel-3/60"
      title={event.data ? JSON.stringify(event.data) : undefined}
    >
      <span className="w-14 shrink-0 text-dim">{formatTime(event.at)}</span>
      <span className="w-[52px] shrink-0 truncate text-dim">{event.channel}</span>
      <span className={cn('min-w-0 flex-1 truncate', statusTone)}>
        {event.name}
        {event.phase ? ` · ${event.phase}` : ''}
        {event.durMs !== undefined ? ` · ${formatMs(event.durMs)}` : ''}
        {detail ? <span className="text-dim"> · {detail}</span> : null}
      </span>
    </div>
  );
}

export function CopyButton({
  text,
  label,
  copiedLabel = '已复制',
  className,
}: {
  text: string;
  label: string;
  copiedLabel?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const onClick = async () => {
    const ok = await copyToClipboard(text);
    if (!ok) return;
    setCopied(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button
      type="button"
      onClick={() => void onClick()}
      className={cn(
        'shrink-0 rounded-md border border-line-2 px-2 py-0.5 text-[11px] text-muted transition hover:bg-panel-3 hover:text-ink',
        copied && 'border-ok/40 text-ok',
        className,
      )}
    >
      {copied ? copiedLabel : label}
    </button>
  );
}
