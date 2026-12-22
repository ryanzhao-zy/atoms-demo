'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, Sparkles, Wrench } from 'lucide-react';
import type { VersionMetaDTO } from '@/lib/types';
import { versionRawUrl } from '@/lib/client/preview';
import { cn, formatDuration, timeAgo } from '@/lib/client-utils';

export const KIND_META: Record<
  VersionMetaDTO['kind'],
  { label: string; icon: typeof Sparkles; tone: string; rail: string }
> = {
  initial: { label: '初始生成', icon: Sparkles, tone: 'text-accent bg-accent/15', rail: 'bg-accent' },
  edit: { label: '迭代修改', icon: Pencil, tone: 'text-sky-300 bg-sky-400/10', rail: 'bg-sky-400' },
  heal: { label: '自动修复', icon: Wrench, tone: 'text-ok bg-ok/10', rail: 'bg-ok' },
};

interface HoverPreview {
  version: VersionMetaDTO;
  left: number;
  top: number;
}

/**
 * 版本胶片：类型色轨 / 当前光环 / 新版本滑入；
 * hover（或键盘 focus）版本卡时在右侧浮出缩略预览浮窗（portal，避免被侧栏滚动容器裁切）。
 */
export function VersionFilmstrip({
  versions,
  currentVersionId,
  previewVersionId,
  onPreview,
  showHoverPreview = true,
}: {
  versions: VersionMetaDTO[];
  currentVersionId: string | null;
  previewVersionId: string | null;
  onPreview: (versionId: string) => void;
  showHoverPreview?: boolean;
}) {
  const [hovered, setHovered] = useState<HoverPreview | null>(null);

  useEffect(() => {
    if (!hovered) return;
    const clear = () => setHovered(null);
    window.addEventListener('scroll', clear, true);
    return () => window.removeEventListener('scroll', clear, true);
  }, [hovered]);

  if (versions.length === 0) {
    return (
      <div className="px-2 py-6 text-center text-[11px] leading-relaxed text-dim">还没生成版本，先确认一下计划吧</div>
    );
  }

  const openPreview = (version: VersionMetaDTO, element: HTMLElement) => {
    if (!showHoverPreview) return;
    const rect = element.getBoundingClientRect();
    const left = rect.right + 10;
    if (left + 300 > window.innerWidth) return; // 放不下时放弃浮窗（窄屏 / 抽屉里）
    const top = Math.min(Math.max(rect.top, 12), Math.max(12, window.innerHeight - 236));
    setHovered({ version, left, top });
  };

  return (
    <>
      <div className="flex flex-col gap-1" data-testid="version-filmstrip">
        {[...versions].reverse().map((version) => {
          const meta = KIND_META[version.kind];
          const Icon = meta.icon;
          const selected = previewVersionId === version.id;
          const current = version.id === currentVersionId;
          return (
            <button
              key={version.id}
              type="button"
              onClick={() => {
                setHovered(null);
                onPreview(version.id);
              }}
              onMouseEnter={(event) => openPreview(version, event.currentTarget)}
              onMouseLeave={() => setHovered(null)}
              onFocus={(event) => openPreview(version, event.currentTarget)}
              onBlur={() => setHovered(null)}
              data-kind={version.kind}
              className={cn(
                'motion-msg-in group relative w-full overflow-hidden rounded-xl border py-2.5 pr-2.5 pl-3.5 text-left transition',
                selected
                  ? 'border-accent/40 bg-accent/10 shadow-[var(--shadow-card)]'
                  : 'border-transparent hover:border-line hover:bg-panel-2',
              )}
            >
              <span
                className={cn(
                  'absolute inset-y-2 left-0.5 w-[3px] rounded-full',
                  meta.rail,
                  selected ? 'opacity-100' : 'opacity-45',
                )}
                aria-hidden="true"
              />
              <div className="flex items-center gap-2">
                <span className={cn('grid size-6 shrink-0 place-items-center rounded-lg', meta.tone)}>
                  <Icon className="size-3.5" />
                </span>
                <span className="font-mono text-xs font-semibold text-ink">v{version.number}</span>
                <span className="text-[11px] text-muted">{meta.label}</span>
                {current && (
                  <span className="ml-auto rounded bg-ok/15 px-1.5 py-px text-[10px] font-medium text-ok">当前</span>
                )}
              </div>
              <div className="mt-1.5 line-clamp-2 pl-8 text-[11px] leading-relaxed text-muted">{version.summary}</div>
              <div className="mt-1 flex items-center gap-2 pl-8 text-[10px] text-dim" suppressHydrationWarning>
                <span>{timeAgo(version.createdAt)}</span>
                <span className="font-mono">{formatDuration(version.durationMs)}</span>
                {selected && <span className="ml-auto text-accent-2">预览中</span>}
              </div>
            </button>
          );
        })}
      </div>

      {hovered &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-testid="version-preview-popover"
            className="motion-fade-up pointer-events-none fixed z-40 w-[300px] overflow-hidden rounded-xl border border-line-2 bg-panel-2 p-2 shadow-[var(--shadow-pop)]"
            style={{ left: hovered.left, top: hovered.top }}
          >
            <div className="relative aspect-[16/10] w-full overflow-hidden rounded-lg border border-line bg-white">
              <iframe
                src={versionRawUrl(hovered.version.id, { bridge: false })}
                title={`v${hovered.version.number} 预览`}
                sandbox="allow-scripts allow-same-origin"
                tabIndex={-1}
                loading="lazy"
                className="pointer-events-none origin-top-left scale-[0.222] border-0"
                style={{ width: 1280, height: 800 }}
              />
            </div>
            <div className="mt-2 flex items-center gap-2 px-0.5">
              <span className="rounded bg-panel-3 px-1.5 py-0.5 font-mono text-[10px] text-ink">
                v{hovered.version.number}
              </span>
              <span className="text-[11px] text-muted">{KIND_META[hovered.version.kind].label}</span>
              <span className="ml-auto font-mono text-[10px] text-dim">
                {formatDuration(hovered.version.durationMs)}
              </span>
            </div>
            <div className="mt-1 line-clamp-2 px-0.5 text-[11px] leading-relaxed text-muted">
              {hovered.version.summary}
            </div>
            <div className="mt-1.5 px-0.5 text-[10px] text-dim">点击预览此版本</div>
          </div>,
          document.body,
        )}
    </>
  );
}
