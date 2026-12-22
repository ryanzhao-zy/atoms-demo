'use client';

import type { RefObject } from 'react';
import { ArrowUp, GitCompareArrows, LoaderCircle, Share2, Square, X } from 'lucide-react';
import type { Suggestion } from '@/lib/view/suggestions';
import { cn } from '@/lib/client-utils';

/**
 * 工作台输入卡 2.0：
 * - 保留受控 textarea（工作台 DOM 中最后一个 textarea，E2E 契约）；
 * - 建议条（上下文下一步）：快速修改（填充输入框）+ 对比上一版本 + 发布应用，可整体关闭；
 * - 发送按钮三态：idle（箭头）/ running（停止方块，点击取消）/ cancelling（取消中转圈）；
 * - 运行中或未就绪时只读，placeholder 由父级按状态给出；底部适配移动端 safe-area。
 */
export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  running,
  cancelling = false,
  disabled,
  placeholder,
  suggestions,
  onSuggestion,
  onDismissSuggestions,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  running: boolean;
  cancelling?: boolean;
  disabled: boolean;
  placeholder: string;
  suggestions: Suggestion[];
  onSuggestion: (suggestion: Suggestion) => void;
  onDismissSuggestions?: () => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const inputDisabled = disabled || running;
  const canSend = !inputDisabled && value.trim().length >= 2;
  const showSuggestions = !running && suggestions.length > 0;

  return (
    <div
      data-testid="composer"
      className="flex-none border-t border-line bg-panel/50 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:pb-3"
    >
      {showSuggestions && (
        <div data-testid="suggestion-tray" className="mb-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] text-dim">下一步：</span>
          {suggestions.map((suggestion) => {
            if (suggestion.kind === 'fill') {
              return (
                <button
                  key={suggestion.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSuggestion(suggestion)}
                  className="rounded-full border border-line bg-panel px-2.5 py-1 text-[11px] text-muted transition hover:border-accent/40 hover:bg-accent/10 hover:text-ink disabled:opacity-40"
                >
                  {suggestion.label}
                </button>
              );
            }
            const Icon = suggestion.kind === 'compare' ? GitCompareArrows : Share2;
            return (
              <button
                key={suggestion.id}
                type="button"
                disabled={disabled}
                onClick={() => onSuggestion(suggestion)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition disabled:opacity-40',
                  suggestion.kind === 'publish'
                    ? 'border-accent/40 bg-accent/10 text-ink hover:bg-accent/20'
                    : 'border-accent-2/35 bg-accent-2/10 text-accent-2 hover:bg-accent-2/20',
                )}
              >
                <Icon className="size-3" />
                {suggestion.label}
              </button>
            );
          })}
          {onDismissSuggestions && (
            <button
              type="button"
              aria-label="隐藏建议"
              title="隐藏建议"
              onClick={onDismissSuggestions}
              className="ml-auto grid size-5 shrink-0 place-items-center rounded-full text-dim transition hover:bg-panel-2 hover:text-ink"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      )}
      <div className="rounded-xl border border-line bg-panel transition-[border-color,box-shadow] focus-within:border-accent/60 focus-within:shadow-[var(--shadow-card)]">
        <textarea
          ref={inputRef}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!running && canSend) onSend();
            }
          }}
          rows={2}
          disabled={inputDisabled}
          placeholder={placeholder}
          className="w-full resize-none bg-transparent px-3 py-2.5 text-[13px] leading-relaxed text-ink outline-none placeholder:text-dim disabled:opacity-55"
        />
        <div className="flex items-center justify-between gap-2 px-2 pb-2">
          <span className="truncate pl-1 text-[10px] text-dim">
            {running ? '生成中，可点右侧停止（已生成的产物会保留）' : 'Enter 发送 · Shift+Enter 换行'}
          </span>
          {running ? (
            <button
              type="button"
              title={cancelling ? '正在取消…' : '停止生成（已生成的产物会保留）'}
              aria-label="停止生成"
              onClick={onStop}
              disabled={cancelling}
              className="grid size-8 shrink-0 place-items-center rounded-full border border-line-2 bg-panel-2 text-muted transition hover:border-err/50 hover:bg-err/15 hover:text-err disabled:cursor-wait disabled:opacity-70"
            >
              {cancelling ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : (
                <Square className="size-3 fill-current" />
              )}
            </button>
          ) : (
            <button
              type="button"
              title="发送"
              aria-label="发送"
              onClick={onSend}
              disabled={!canSend}
              className={cn(
                'grid size-8 shrink-0 place-items-center rounded-full text-white transition',
                canSend ? 'btn-gradient hover:brightness-110' : 'cursor-not-allowed bg-panel-3 text-dim',
              )}
            >
              <ArrowUp className="size-4" strokeWidth={2.4} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
