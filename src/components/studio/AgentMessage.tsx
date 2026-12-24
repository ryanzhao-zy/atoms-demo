'use client';

import { useState } from 'react';
import { AlertTriangle, Check, Copy, LoaderCircle, PencilLine, RotateCw, Sparkles } from 'lucide-react';
import type { MessageDTO, Plan, VersionMetaDTO } from '@/lib/types';
import { AgentBadge } from '@/components/agent/AgentBadge';
import { cn, copyToClipboard, formatDuration, formatTokens } from '@/lib/client-utils';

function clock(at: number): string {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function CopyMessageButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title="复制消息"
      aria-label="复制消息"
      onClick={async () => {
        const ok = await copyToClipboard(text);
        if (!ok) return;
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      }}
      className="grid size-5 place-items-center rounded text-dim transition hover:bg-panel-2 hover:text-ink"
    >
      {copied ? <Check className="size-3 text-ok" /> : <Copy className="size-3" />}
    </button>
  );
}

const ACTION_BTN =
  'grid size-5 place-items-center rounded text-dim transition hover:bg-panel-2 hover:text-ink disabled:opacity-40';

/**
 * 对话消息：
 * - 用户气泡：hover 出现时间 / 再编辑（放回输入框）/ 复制；
 * - 结果卡：角色头像 + 版本元数据 + hover 操作（复制 / 失败时重试）；
 * - 计划消息卡 / Heal 提示 pill。
 */
export function AgentMessage({
  m,
  version,
  currentVersionId,
  onPreview,
  onReEdit,
  onRetry,
  retrying = false,
}: {
  m: MessageDTO;
  version?: VersionMetaDTO;
  currentVersionId: string | null;
  onPreview: (versionId: string) => void;
  onReEdit?: (content: string) => void;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  if (m.role === 'user' && (m.kind === 'prompt' || m.kind === 'edit' || m.kind === 'chat')) {
    return (
      <div className="motion-msg-in group flex justify-end" data-testid="message" data-kind={m.kind}>
        <div className="min-w-0 max-w-[88%]">
          <div className="whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-accent/25 bg-accent/15 px-3.5 py-2.5 text-[13px] leading-relaxed text-ink">
            {m.content}
          </div>
          <div className="mt-1 flex items-center justify-end gap-1.5 text-[10px] text-dim opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
            <span suppressHydrationWarning>{clock(m.createdAt)}</span>
            {onReEdit && (
              <button
                type="button"
                title="再编辑（放回输入框）"
                aria-label="再编辑"
                onClick={() => onReEdit(m.content)}
                className={ACTION_BTN}
              >
                <PencilLine className="size-3" />
              </button>
            )}
            <CopyMessageButton text={m.content} />
          </div>
        </div>
      </div>
    );
  }

  if (m.role === 'user' && m.kind === 'heal') {
    return (
      <div className="motion-msg-in flex justify-center">
        <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-warn/25 bg-warn/10 px-3 py-1 text-[11px] text-warn">
          <AlertTriangle className="size-3 shrink-0" />
          <span className="truncate">{m.content}</span>
        </div>
      </div>
    );
  }

  if (m.role === 'assistant' && m.kind === 'plan') {
    let plan: Plan | null = null;
    try {
      plan = JSON.parse(m.content) as Plan;
    } catch {
      plan = null;
    }
    if (!plan) return null;
    return (
      <div className="motion-msg-in rounded-2xl border border-line bg-panel p-3.5">
        <AgentBadge agent="emma" size={22} sub="产品方案" />
        <div className="mt-2 text-sm font-semibold">{plan.title}</div>
        {plan.summary && <div className="mt-0.5 text-xs leading-relaxed text-muted">{plan.summary}</div>}
      </div>
    );
  }

  if (m.role === 'assistant' && m.kind === 'chat') {
    return (
      <div
        className="motion-msg-in group rounded-2xl border border-line bg-panel p-3.5 shadow-[var(--shadow-card)]"
        data-testid="message"
        data-kind="chat"
      >
        <div className="flex items-center gap-2">
          <AgentBadge agent="mike" size={22} sub="项目助理" />
          <div className="ml-auto flex items-center gap-1 text-[10px] text-dim opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
            <span suppressHydrationWarning>{clock(m.createdAt)}</span>
            <CopyMessageButton text={m.content} />
          </div>
        </div>
        <div className="mt-2 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink">{m.content}</div>
      </div>
    );
  }

  if (m.role === 'assistant' && m.kind === 'result') {
    const failed = m.content.startsWith('失败（') || m.content.startsWith('自检未通过');
    const agent = version?.kind === 'heal' ? 'healer' : 'alex';
    return (
      <div
        className="motion-msg-in group rounded-2xl border border-line bg-panel p-3.5 shadow-[var(--shadow-card)]"
        data-testid="message"
        data-kind="result"
      >
        <div className="flex items-center gap-2">
          <AgentBadge
            agent={agent}
            state={failed ? 'error' : 'done'}
            size={22}
            sub={failed ? '未能完成' : version?.kind === 'heal' ? '自动修复' : '交付结果'}
          />
          <div className="ml-auto flex items-center gap-1 text-[10px] text-dim opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
            <span suppressHydrationWarning>{clock(m.createdAt)}</span>
            {onRetry && (
              <button
                type="button"
                title="重试上一次修改"
                aria-label="重试"
                disabled={retrying}
                onClick={onRetry}
                className={ACTION_BTN}
              >
                {retrying ? <LoaderCircle className="size-3 animate-spin" /> : <RotateCw className="size-3" />}
              </button>
            )}
            <CopyMessageButton text={m.content} />
          </div>
        </div>
        <div className="mt-2 flex items-start gap-2">
          <span
            className={cn(
              'mt-0.5 grid size-4 shrink-0 place-items-center rounded-full',
              failed ? 'bg-err/15 text-err' : 'bg-ok/15 text-ok',
            )}
          >
            {failed ? <AlertTriangle className="size-2.5" /> : <Check className="size-2.5" />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium leading-snug text-ink">{m.content}</div>
            {version && (
              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-dim">
                <span className="font-mono">{formatDuration(version.durationMs)}</span>
                <span className="font-mono">
                  {formatTokens(version.promptTokens + version.completionTokens)} tokens
                </span>
                <span className="max-w-[140px] truncate font-mono" title={version.model}>
                  {(version.model || 'mock').split('/').pop()}
                </span>
                {version.id === currentVersionId && (
                  <span className="rounded bg-accent/15 px-1.5 py-px font-medium text-accent">当前</span>
                )}
              </div>
            )}
          </div>
          {m.versionId && (
            <button
              type="button"
              onClick={() => onPreview(m.versionId as string)}
              className="shrink-0 rounded-lg border border-line-2 bg-panel-2 px-2 py-1 text-[11px] text-muted transition hover:border-accent/40 hover:text-ink"
            >
              预览
            </button>
          )}
        </div>
      </div>
    );
  }

  return null;
}

/** 只读回答的流式气泡：在 SSE delta 到达阶段展示 Mike 的回答与收口光标 */
export function ChatStreamingCard({ text }: { text: string }) {
  return (
    <div
      className="motion-msg-in rounded-2xl rounded-tl-md border border-line bg-panel p-3.5 shadow-[var(--shadow-card)]"
      data-testid="chat-streaming"
      aria-live="polite"
    >
      <div className="flex items-center gap-2">
        <AgentBadge agent="mike" state="thinking" size={22} sub="项目助理" />
      </div>
      <div className="mt-2 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink">
        {text ? (
          <>
            {text}
            <span className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-accent" />
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted">
            <LoaderCircle className="size-3.5 animate-spin" />
            正在思考…
          </span>
        )}
      </div>
    </div>
  );
}

/** 空对话引导卡（占位样式与旧版保持一致的文案语义） */
export function EmptyConversationNote({ error }: { error: boolean }) {
  return (
    <div className="animate-fade-up flex items-center justify-center gap-2 rounded-2xl border border-dashed border-line-2 bg-panel/40 px-4 py-6 text-center text-xs leading-relaxed text-muted">
      {!error && <Sparkles className="size-3.5 shrink-0 text-accent" />}
      <span>
        {error
          ? '本次生成失败，可以点击「重试构建」再来一次，或返回首页重新发起。'
          : '小队正在集合，第一份方案马上出现在这里…'}
      </span>
    </div>
  );
}
