'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { Gauge, Minus, PanelRight, X } from 'lucide-react';
import { PERF_CONSOLE_AVAILABLE } from '@/lib/perf/available';
import { PERF_MAX_EVENTS, getPerfEvents, setPerfDebugEnabled, startPerfRun, subscribePerfEvents } from '@/lib/perf/bus';
import { getPerfSnapshot, startPerfMonitor, subscribePerfSnapshot } from '@/lib/perf/monitor';
import type { PerfEvent, PerfSnapshot } from '@/lib/perf/types';
import { cn } from '@/lib/client-utils';
import PerformanceTab from './PerformanceTab';
import EventsTab from './EventsTab';
import HelpTab from './HelpTab';

/**
 * Web 性能调试（参考 ai3d-lab-demo 的 LabDebugConsole）。
 *
 * 结构与参考工程对齐：浮窗 / 停靠 / 最小化 / 拖拽 / 缩放 / localStorage 持久化 /
 * 快捷键（Ctrl/⌘+Shift+D）/ ?perf=1 直达；面板挂载即开启调试总线与采集器（黑匣子），
 * 打开面板只是查看已经记录的数据。生产构建默认关闭（PERF_CONSOLE_AVAILABLE）。
 */

const STORAGE_PREFIX = 'nucleus-perf';
const KEYS = {
  open: `${STORAGE_PREFIX}:open`,
  dock: `${STORAGE_PREFIX}:dock`,
  w: `${STORAGE_PREFIX}:w`,
  h: `${STORAGE_PREFIX}:h`,
  x: `${STORAGE_PREFIX}:x`,
  y: `${STORAGE_PREFIX}:y`,
  tab: `${STORAGE_PREFIX}:tab`,
};

const DEFAULT_W = 580;
const DEFAULT_H = 680;
const MIN_W = 380;
const MIN_H = 360;

export default function PerfConsole() {
  if (!PERF_CONSOLE_AVAILABLE) return null;
  return <PerfConsoleInner />;
}

function PerfConsoleInner() {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [docked, setDocked] = useState(false);
  const [tab, setTab] = useState('perf');
  const [size, setSize] = useState({ w: DEFAULT_W, h: DEFAULT_H });
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [events, setEvents] = useState<PerfEvent[]>([]);
  const [snapshot, setSnapshot] = useState<PerfSnapshot>(() => getPerfSnapshot());

  const positionRef = useRef(position);
  useEffect(() => {
    positionRef.current = position;
  }, [position]);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null>(null);
  const resizeRef = useRef<{
    startX: number;
    startY: number;
    baseW: number;
    baseH: number;
  } | null>(null);

  // portal 就绪守卫：SSR 不渲染，客户端挂载后一次性切换
  useEffect(() => {
    setMounted(true);
  }, []);

  // 调试总线与采集器：面板挂载即开启，保证「先遇到问题、后打开面板」也能看到数据
  useEffect(() => {
    setPerfDebugEnabled(true);
    if (getPerfEvents().length === 0) startPerfRun('nucleus');
    setEvents([...getPerfEvents()]);
    const unsubscribeEvents = subscribePerfEvents((event) => {
      if (event.channel === 'debug' && event.name === 'run-start') {
        setEvents([event]);
        return;
      }
      setEvents((previous) => [...previous.slice(-(PERF_MAX_EVENTS - 1)), event]);
    });
    const stopMonitor = startPerfMonitor();
    setSnapshot(getPerfSnapshot());
    const unsubscribeSnapshot = subscribePerfSnapshot(setSnapshot);
    return () => {
      unsubscribeSnapshot();
      stopMonitor();
      unsubscribeEvents();
      setPerfDebugEnabled(false);
    };
  }, []);

  // 恢复开关 / 停靠 / 尺寸 / 位置；?perf=1|events 直达
  useEffect(() => {
    try {
      const perfParam = new URLSearchParams(window.location.search).get('perf');
      if (perfParam || localStorage.getItem(KEYS.open) === 'true') {
        setOpen(true);
        const savedTab = localStorage.getItem(KEYS.tab);
        if (perfParam && perfParam !== 'true' && perfParam !== '1') setTab(perfParam);
        else if (savedTab) setTab(savedTab);
      }
      setDocked(localStorage.getItem(KEYS.dock) === 'true');
      const w = parseInt(localStorage.getItem(KEYS.w) ?? '', 10);
      const h = parseInt(localStorage.getItem(KEYS.h) ?? '', 10);
      const x = parseInt(localStorage.getItem(KEYS.x) ?? '', 10);
      const y = parseInt(localStorage.getItem(KEYS.y) ?? '', 10);
      const restoredW = w >= MIN_W ? w : DEFAULT_W;
      const restoredH = h >= MIN_H ? h : DEFAULT_H;
      setSize({ w: restoredW, h: restoredH });
      if (Number.isFinite(x) && Number.isFinite(y)) {
        setPosition({
          x: Math.min(Math.max(x, -(restoredW - 80)), window.innerWidth - 80),
          y: Math.min(Math.max(y, 0), window.innerHeight - 80),
        });
      }
    } catch {
      /* localStorage 不可用时保持默认 */
    }
  }, []);

  useEffect(() => {
    if (!mounted) return;
    try {
      localStorage.setItem(KEYS.open, String(open));
    } catch {
      /* 存储不可用 */
    }
  }, [open, mounted]);

  useEffect(() => {
    if (!mounted) return;
    try {
      localStorage.setItem(KEYS.tab, tab);
    } catch {
      /* 存储不可用 */
    }
  }, [mounted, tab]);

  // 关闭后重置最小化，下次从入口打开时直接看到面板
  useEffect(() => {
    if (!open) setMinimized(false);
  }, [open]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.code === 'KeyD') {
        event.preventDefault();
        setOpen((value) => !value);
      }
      if (event.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // 视口缩小后重新 clamp 浮窗位置，防止拖出去找不回
  useEffect(() => {
    if (docked) return;
    const clampToViewport = () => {
      setPosition((current) => {
        const next = {
          x: Math.min(Math.max(current.x, -(size.w - 80)), window.innerWidth - 80),
          y: Math.min(Math.max(current.y, 0), window.innerHeight - 80),
        };
        return next.x === current.x && next.y === current.y ? current : next;
      });
    };
    window.addEventListener('resize', clampToViewport);
    return () => window.removeEventListener('resize', clampToViewport);
  }, [docked, size.w]);

  const clampPosition = useCallback((x: number, y: number, w: number) => {
    return {
      x: Math.min(Math.max(x, -(w - 80)), window.innerWidth - 80),
      y: Math.min(Math.max(y, 0), window.innerHeight - 80),
    };
  }, []);

  const onDragStart = useCallback(
    (event: ReactMouseEvent) => {
      if (docked) return;
      if ((event.target as HTMLElement).closest('button')) return;
      dragRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        baseX: position.x,
        baseY: position.y,
      };
      const onMove = (moveEvent: MouseEvent) => {
        if (!dragRef.current) return;
        setPosition(
          clampPosition(
            dragRef.current.baseX + moveEvent.clientX - dragRef.current.startX,
            dragRef.current.baseY + moveEvent.clientY - dragRef.current.startY,
            size.w,
          ),
        );
      };
      const onUp = () => {
        dragRef.current = null;
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        try {
          const { x, y } = positionRef.current;
          localStorage.setItem(KEYS.x, String(x));
          localStorage.setItem(KEYS.y, String(y));
        } catch {
          /* 存储不可用 */
        }
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [clampPosition, docked, position.x, position.y, size.w],
  );

  const onResizeStart = useCallback(
    (event: ReactMouseEvent) => {
      event.stopPropagation();
      resizeRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        baseW: size.w,
        baseH: size.h,
      };
      const onMove = (moveEvent: MouseEvent) => {
        if (!resizeRef.current) return;
        const w = Math.max(MIN_W, resizeRef.current.baseW + moveEvent.clientX - resizeRef.current.startX);
        const h = Math.max(MIN_H, resizeRef.current.baseH + moveEvent.clientY - resizeRef.current.startY);
        setSize({ w, h });
        try {
          localStorage.setItem(KEYS.w, String(w));
          localStorage.setItem(KEYS.h, String(h));
        } catch {
          /* 存储不可用 */
        }
      };
      const onUp = () => {
        resizeRef.current = null;
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [size.h, size.w],
  );

  const toggleDock = () => {
    setDocked((value) => {
      try {
        localStorage.setItem(KEYS.dock, String(!value));
      } catch {
        /* 存储不可用 */
      }
      return !value;
    });
  };

  const refreshEvents = useCallback(() => {
    setEvents([...getPerfEvents()]);
  }, []);

  const tabs = useMemo(
    () => [
      { id: 'perf', label: '性能', render: () => <PerformanceTab snapshot={snapshot} /> },
      {
        id: 'events',
        label: '事件',
        render: () => <EventsTab events={events} snapshot={snapshot} runLabel="Nucleus" onRefresh={refreshEvents} />,
      },
      { id: 'help', label: '帮助', render: () => <HelpTab onOpenTab={setTab} /> },
    ],
    [events, refreshEvents, snapshot],
  );
  const activeTab = tabs.find((item) => item.id === tab) ?? tabs[0]!;

  // 旧版本 / 非法 Tab id 回到首个可用 Tab
  useEffect(() => {
    if (!mounted) return;
    if (!tabs.some((item) => item.id === tab)) setTab('perf');
  }, [mounted, tab, tabs]);

  if (!mounted) return null;

  const sample = snapshot.sample;
  const heapMiB = sample?.heapUsedMiB ?? null;
  const fpsText = sample && sample.visible ? `${sample.fps} fps` : '—';
  const heapText = heapMiB != null ? `heap ${heapMiB.toFixed(0)} MB` : 'heap —';

  const panel = (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed right-4 bottom-4 z-[9999] flex items-center gap-1.5 rounded-full border border-line-2 bg-panel/95 px-3 py-2 text-xs text-muted shadow-xl backdrop-blur transition hover:border-accent/50 hover:text-ink"
          title="打开 Web 性能调试 (Ctrl/⌘+Shift+D)"
          aria-label="打开 Web 性能调试"
        >
          <Gauge className="size-3.5 text-accent" />
          Web 性能
          {sample && sample.visible && <span className="font-mono text-[10px] text-dim">{sample.fps} fps</span>}
        </button>
      )}

      {open && minimized && (
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className="fixed bottom-4 left-4 z-[9999] flex items-center gap-2 rounded-full border border-line-2 bg-panel/95 px-3 py-2 shadow-xl backdrop-blur transition hover:border-accent/50"
          title="展开 Web 性能调试"
          aria-label="展开 Web 性能调试"
        >
          <Gauge className="size-3.5 text-accent" />
          <span className="text-xs text-ink">Web 性能调试</span>
          <span className="font-mono text-[10px] text-dim">{fpsText}</span>
          <span className="font-mono text-[10px] text-dim">{heapText}</span>
        </button>
      )}

      {open && !minimized && (
        <div
          role="dialog"
          aria-label="Web 性能调试"
          className={cn(
            'fixed z-[9999] flex flex-col overflow-hidden rounded-xl border border-line-2 bg-panel text-ink shadow-2xl',
            docked ? 'inset-y-2 right-2 w-[min(580px,calc(100vw-16px))]' : 'right-4 bottom-4',
          )}
          style={
            docked
              ? undefined
              : {
                  width: `min(${size.w}px, calc(100vw - 16px))`,
                  height: `min(${size.h}px, calc(100vh - 32px))`,
                  transform: `translate(${position.x}px, ${position.y}px)`,
                }
          }
        >
          <div
            className={cn(
              'flex select-none items-center justify-between gap-2 border-b border-line bg-panel-2/80 px-2.5 py-1.5',
              !docked && 'cursor-move',
            )}
            onMouseDown={docked ? undefined : onDragStart}
          >
            <div className="flex min-w-0 items-center gap-2 text-xs text-ink">
              <Gauge className="size-3.5 shrink-0 text-accent" />
              <span className="rounded bg-panel-3 px-1 text-[10px] text-muted">
                {process.env.NODE_ENV === 'production' ? 'prod' : 'dev'}
              </span>
              <span className="min-w-0 truncate font-medium">Web 性能调试</span>
              <span className="hidden shrink-0 font-mono text-[10px] text-dim sm:inline">{fpsText}</span>
              <span className="shrink-0 font-mono text-[10px] text-dim">{heapText}</span>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={toggleDock}
                title={docked ? '改为浮窗' : '停靠右侧'}
                aria-label={docked ? '改为浮窗' : '停靠右侧'}
                aria-pressed={docked}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted transition-colors hover:bg-panel-3 hover:text-ink"
              >
                <PanelRight className="size-3" />
                <span className="hidden sm:inline">{docked ? '浮窗' : '停靠'}</span>
              </button>
              <button
                type="button"
                onClick={() => setMinimized(true)}
                title="最小化"
                aria-label="最小化 Web 性能调试"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted transition-colors hover:bg-panel-3 hover:text-ink"
              >
                <Minus className="size-3" />
                <span className="hidden sm:inline">收起</span>
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                title="关闭 (ESC)"
                aria-label="关闭 Web 性能调试"
                className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] text-muted transition-colors hover:bg-err/20 hover:text-err"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>

          <div
            className="flex overflow-x-auto border-b border-line bg-panel-2/40"
            role="tablist"
            aria-label="Web 性能调试视图"
          >
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={activeTab.id === item.id}
                onClick={() => setTab(item.id)}
                className={cn(
                  'shrink-0 whitespace-nowrap px-3 py-1.5 text-xs font-medium transition-colors',
                  activeTab.id === item.id
                    ? 'border-b-2 border-accent bg-accent/10 text-accent-2'
                    : 'text-muted hover:text-ink',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="scroll-thin min-h-0 flex-1 overflow-auto p-2.5">{activeTab.render()}</div>

          {!docked && (
            <div
              className="absolute right-0 bottom-0 z-10 h-5 w-5 cursor-se-resize text-dim/70"
              onMouseDown={onResizeStart}
              aria-hidden="true"
            >
              <svg viewBox="0 0 16 16" className="h-full w-full" fill="currentColor">
                <path d="M14 14L14 10L10 14zM14 14L10 14L14 10z" opacity=".6" />
                <path d="M14 14L14 12L12 14zM14 14L12 14L14 12z" opacity=".8" />
              </svg>
            </div>
          )}
        </div>
      )}
    </>
  );

  return createPortal(panel, document.body);
}
