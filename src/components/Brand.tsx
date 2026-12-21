import { Sparkles } from 'lucide-react';
import { cn } from '@/lib/client-utils';

export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-[10px] bg-gradient-to-br from-[#8b6cff] to-[#22b8d6] text-white shadow-[0_6px_18px_-8px_rgba(139,108,255,.9)]',
        className,
      )}
    >
      <Sparkles className="size-4" strokeWidth={2.2} />
    </span>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <LogoMark />
      {!compact && (
        <span className="flex items-baseline gap-2">
          <span className="text-[15px] font-semibold tracking-tight text-ink">Nucleus</span>
          <span className="hidden text-[11px] font-medium tracking-wide text-dim sm:inline">Atoms-like Demo</span>
        </span>
      )}
    </span>
  );
}

export function ModeBadge({ llm }: { llm: { mode: 'mock' | 'live'; model: string } }) {
  if (llm.mode === 'live') {
    const shortModel = llm.model.split('/').pop() ?? llm.model;
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full border border-ok/25 bg-ok/10 px-2.5 py-1 text-[11px] font-medium text-ok"
        title={`当前使用真实模型：${llm.model}`}
      >
        <span className="size-1.5 rounded-full bg-ok" />
        Live · <span className="max-w-[160px] truncate font-mono">{shortModel}</span>
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border border-warn/25 bg-warn/10 px-2.5 py-1 text-[11px] font-medium text-warn"
      title="未配置 LLM_API_KEY：使用内置 Mock 提供方模拟生成过程，填入 Key 后自动切换真实模型"
    >
      <span className="size-1.5 animate-pulse-soft rounded-full bg-warn" />
      Mock 演示模式
    </span>
  );
}
