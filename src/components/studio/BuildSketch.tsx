'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { AgentId } from '@/lib/types';
import { agentMeta } from '@/lib/view/agents';
import { extractSketch } from '@/lib/view/buildSketch';
import { AgentBadge } from '@/components/agent/AgentBadge';
import { cn } from '@/lib/client-utils';

function formatKB(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/**
 * 构建实时素描：替代原始 HTML `<pre>`。
 * - 里程碑只反映已出现的结构（只增不减），不造假进度；
 * - 遥测：已写入行数 / 字节 / 交互控件数 / 耗时；
 * - 原始输出默认收进 disclosure，给开发者按需查看；
 * - 文本更新节流 120ms（leading + trailing），避免每 token 重渲染。
 */
export function BuildSketch({
  agent,
  kind,
  text,
  elapsedMs,
  compact = false,
  className,
}: {
  agent: AgentId;
  kind: 'build' | 'edit' | 'heal';
  text: string;
  elapsedMs: number;
  compact?: boolean;
  className?: string;
}) {
  const meta = agentMeta(agent);
  const isHeal = kind === 'heal' || agent === 'healer';
  const [snapText, setSnapText] = useState(text);
  const latestRef = useRef(text);
  const lastAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);

  useEffect(() => {
    latestRef.current = text;
    const now = performance.now();
    const wait = 120 - (now - lastAtRef.current);
    if (wait <= 0) {
      lastAtRef.current = now;
      setSnapText(text);
      return;
    }
    if (timerRef.current == null) {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        lastAtRef.current = performance.now();
        setSnapText(latestRef.current);
      }, wait);
    }
  }, [text]);

  useEffect(
    () => () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  useEffect(() => {
    const el = preRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [text]);

  const sketch = useMemo(() => extractSketch(snapText), [snapText]);
  const title = isHeal ? '正在修复' : kind === 'edit' ? '正在按你的要求修改' : '正在搭建';
  const phaseText = isHeal ? meta.thinking : sketch.phaseLabel;
  const hasOutput = sketch.chars > 0;

  return (
    <div
      data-testid="build-sketch"
      data-kind={kind}
      data-agent={agent}
      className={cn(
        'motion-msg-in rounded-2xl border bg-panel',
        isHeal ? 'border-ok/30' : 'border-line',
        compact ? 'p-3' : 'p-3.5',
        className,
      )}
    >
      <div className="flex items-center gap-2">
        <AgentBadge
          agent={agent}
          state="thinking"
          size={22}
          sub={isHeal ? '自动修复' : kind === 'edit' ? '迭代修改' : '全栈构建'}
        />
        <span className="ml-auto shrink-0 whitespace-nowrap font-mono text-[11px] text-dim">
          {(elapsedMs / 1000).toFixed(1)}s
        </span>
      </div>

      <div className="mt-2 flex items-center gap-2 text-[11px] leading-4">
        <span className="truncate font-medium text-muted">{title}</span>
        <span className="text-dim">·</span>
        <span className="motion-shimmer-text min-w-0 truncate">{phaseText}</span>
      </div>

      <div className="mt-2.5 rounded-xl border border-line bg-bg/60 p-2">
        <div className="grid grid-cols-2 gap-1.5">
          {sketch.milestones.map((milestone, index) => (
            <div
              key={milestone.id}
              data-milestone={milestone.id}
              className="motion-milestone flex min-w-0 items-center gap-1.5 rounded-lg border border-line bg-panel-2/70 px-2 py-1.5 text-[11px] text-muted"
              style={{ animationDelay: `${Math.min(index, 6) * 40}ms` }}
            >
              <Check className="size-3 shrink-0 text-ok" strokeWidth={2.4} />
              <span className="truncate">{milestone.label}</span>
            </div>
          ))}
          {sketch.nextMilestone && (
            <div
              data-milestone-pending={sketch.nextMilestone.id}
              className="flex min-w-0 items-center gap-1.5 rounded-lg border border-dashed border-line px-2 py-1.5 text-[11px] text-dim"
            >
              <span className="size-1.5 shrink-0 animate-pulse-soft rounded-full bg-accent/70" />
              <span className="motion-shimmer-text truncate">{sketch.nextMilestone.label}</span>
            </div>
          )}
          {!hasOutput && (
            <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-dashed border-line px-2 py-1.5 text-[11px] text-dim">
              <span className="size-1.5 shrink-0 animate-pulse-soft rounded-full bg-accent/70" />
              <span className="motion-shimmer-text truncate">等待模型落笔…</span>
            </div>
          )}
        </div>
        {hasOutput && (
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-dim">
            <span>已写入 {sketch.lines} 行</span>
            <span>·</span>
            <span>{formatKB(sketch.bytes)}</span>
            <span>·</span>
            <span>{sketch.controls} 个交互控件</span>
            <span>·</span>
            <span>{(elapsedMs / 1000).toFixed(1)}s</span>
          </div>
        )}
      </div>

      <details className="group mt-2">
        <summary className="inline-flex cursor-pointer select-none items-center gap-1 text-[11px] text-dim transition-colors hover:text-muted">
          查看原始输出
        </summary>
        <pre
          ref={preRef}
          className="scroll-thin mt-1.5 max-h-36 overflow-y-auto whitespace-pre-wrap break-all rounded-xl bg-bg/80 p-2.5 font-mono text-[11px] leading-relaxed text-muted"
        >
          {text || '等待模型输出…'}
        </pre>
      </details>
    </div>
  );
}
