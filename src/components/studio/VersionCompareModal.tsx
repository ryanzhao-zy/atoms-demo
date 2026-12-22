'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, GitCompareArrows, X } from 'lucide-react';
import type { VerifyIssue, VersionMetaDTO } from '@/lib/types';
import { computeLineDiff, type LineDiff } from '@/lib/view/diff';
import { cn } from '@/lib/client-utils';

/**
 * 版本对比 / Healer 修复明细弹窗：
 * 拉取两个版本的干净源码（bridge=0），行级 LCS diff + 统计；可附带修复前的问题列表。
 */
export function VersionCompareModal({
  fromVersion,
  toVersion,
  title,
  issues,
  onClose,
}: {
  fromVersion: VersionMetaDTO;
  toVersion: VersionMetaDTO;
  title: string;
  issues?: VerifyIssue[];
  onClose: () => void;
}) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [diff, setDiff] = useState<LineDiff | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setStatus('loading');
    setError(null);
    const loadRaw = (id: string, label: string) =>
      fetch(`/api/versions/${id}/raw?bridge=0`, { cache: 'no-store' }).then((res) => {
        if (!res.ok) throw new Error(`${label}加载失败（${res.status}）`);
        return res.text();
      });
    Promise.all([loadRaw(fromVersion.id, '旧版本'), loadRaw(toVersion.id, '新版本')])
      .then(([before, after]) => {
        if (!alive) return;
        setDiff(computeLineDiff(before, after));
        setStatus('ready');
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : '加载失败');
        setStatus('error');
      });
    return () => {
      alive = false;
    };
  }, [fromVersion.id, toVersion.id]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-6"
      onClick={onClose}
    >
      <div
        data-testid="version-compare"
        role="dialog"
        aria-label={title}
        className="motion-pop flex h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line-2 bg-panel shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex h-12 flex-none items-center gap-2.5 border-b border-line px-4">
          <GitCompareArrows className="size-4 shrink-0 text-accent" />
          <span className="truncate text-sm font-semibold">{title}</span>
          <span className="shrink-0 rounded border border-line-2 bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-muted">
            v{fromVersion.number} → v{toVersion.number}
          </span>
          {diff && (
            <span className="ml-auto hidden shrink-0 items-center gap-2 font-mono text-[11px] sm:flex">
              <span className="text-ok">+{diff.added}</span>
              <span className="text-err">-{diff.removed}</span>
              <span className="text-dim">={diff.unchanged}</span>
            </span>
          )}
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="ml-1 grid size-8 shrink-0 place-items-center rounded-lg text-dim transition hover:bg-panel-2 hover:text-ink"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-1 border-b border-line/60 px-4 py-2 text-[11px] text-muted">
          <span className="truncate">
            {fromVersion.summary} <span className="text-dim">→</span> {toVersion.summary}
          </span>
          {diff && (
            <span className="ml-auto flex shrink-0 items-center gap-2 font-mono text-[10px] sm:hidden">
              <span className="text-ok">+{diff.added}</span>
              <span className="text-err">-{diff.removed}</span>
            </span>
          )}
        </div>

        {issues && issues.length > 0 && (
          <div className="flex flex-none flex-wrap items-start gap-1.5 border-b border-line/60 px-4 py-2">
            <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-ok">
              <CheckCircle2 className="size-3" />
              修复前问题
            </span>
            {issues.slice(0, 3).map((issue, index) => (
              <span
                key={`${issue.code}-${index}`}
                className="max-w-full truncate rounded-md border border-ok/20 bg-ok/10 px-1.5 py-0.5 font-mono text-[10px] text-muted"
                title={issue.message}
              >
                {issue.message}
              </span>
            ))}
            {issues.length > 3 && <span className="text-[10px] text-dim">+{issues.length - 3}</span>}
          </div>
        )}

        <div className="scroll-thin min-h-0 flex-1 overflow-auto bg-bg/40 font-mono text-[11px] leading-5">
          {status === 'loading' && <div className="p-4 text-muted">正在加载并对比源码…</div>}
          {status === 'error' && <div className="p-4 text-err">{error ?? '加载失败'}</div>}
          {status === 'ready' && diff && (
            <>
              {diff.ops.length === 0 ? (
                <div className="p-4 text-muted">两个版本内容完全一致。</div>
              ) : (
                diff.ops.map((op, index) => (
                  <div
                    key={index}
                    className={cn('flex', op.type === 'add' ? 'bg-ok/10' : op.type === 'del' ? 'bg-err/10' : undefined)}
                    data-diff-type={op.type}
                  >
                    <span className="w-10 shrink-0 border-r border-line/60 px-1 text-right text-[10px] text-dim select-none">
                      {op.oldLine ?? ''}
                    </span>
                    <span className="w-10 shrink-0 border-r border-line/60 px-1 text-right text-[10px] text-dim select-none">
                      {op.newLine ?? ''}
                    </span>
                    <span
                      className={cn(
                        'w-5 shrink-0 text-center select-none',
                        op.type === 'add' ? 'text-ok' : op.type === 'del' ? 'text-err' : 'text-dim',
                      )}
                    >
                      {op.type === 'add' ? '+' : op.type === 'del' ? '-' : ' '}
                    </span>
                    <span
                      className={cn(
                        'min-w-0 flex-1 pr-3 whitespace-pre',
                        op.type === 'same' ? 'text-dim' : op.type === 'add' ? 'text-ok' : 'text-err',
                      )}
                    >
                      {op.text || ' '}
                    </span>
                  </div>
                ))
              )}
              {diff.truncated && (
                <div className="border-t border-line px-4 py-2 text-[11px] text-dim">
                  差异较多，仅展示前 {diff.ops.length} 行（统计为全量）。
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
