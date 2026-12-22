import { emitPerfEvent, subscribePerfEvents } from './bus.ts';
import {
  buildPreviewReport,
  createInitialVitals,
  normalizePreviewPayload,
  normalizeResourceName,
  perfSampleText,
  summarizeFrameTimestamps,
  summarizeLongTasks,
  summarizeResources,
} from './metrics.ts';
import type {
  LongTaskRecord,
  PerfEnvironment,
  PerfSample,
  PerfSnapshot,
  PreviewPerfReport,
  ResourceRecord,
  WebVitals,
} from './types.ts';

/**
 * 浏览器侧前端性能采集器（单例，PerfConsole 挂载时启动，卸载时完整还原）。
 *
 * 采集口径（浏览器真正可观测的量）：
 * - rAF 帧率 / 帧间隔分位 / 掉帧 / 长帧（p95 相对 60fps 单帧预算换算占用率）；
 * - 250ms 心跳定时器延迟（主线程卡顿代理指标）；
 * - PerformanceObserver：longtask / layout-shift / LCP / paint / event（INP 近似）/ navigation / resource；
 * - JS heap（仅 Chromium 暴露 performance.memory）与 DOM 节点数；
 * - window error / unhandledrejection / console.error 与 fetch 包装（事件总线）；
 * - 预览 iframe 探针的 postMessage 上报（跨 origin，无法由宿主直接读取）。
 *
 * 纯统计逻辑在 metrics.ts（有单测）；本文件只负责接线与清理。
 */

const SAMPLE_WINDOW_MS = 500;
const HEARTBEAT_INTERVAL_MS = 250;
const FRAME_EVENT_THROTTLE_MS = 1000;
const PREVIEW_EVENT_THROTTLE_MS = 5000;
const PREVIEW_STALE_MS = 4000;
const MAX_LONG_TASKS = 200;
const MAX_RESOURCES = 1000;

const EMPTY_SNAPSHOT: PerfSnapshot = {
  startedAt: 0,
  sample: null,
  vitals: createInitialVitals(),
  longTasks: summarizeLongTasks([]),
  resources: summarizeResources([]),
  preview: null,
  environment: null,
  errorCount: 0,
  activeStreams: 0,
};

let currentSnapshot: PerfSnapshot = EMPTY_SNAPSHOT;
const listeners = new Set<(snapshot: PerfSnapshot) => void>();
let startCount = 0;
let teardown: (() => void) | null = null;

export function getPerfSnapshot(): PerfSnapshot {
  return currentSnapshot;
}

export function subscribePerfSnapshot(listener: (snapshot: PerfSnapshot) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function publish(next: PerfSnapshot): void {
  currentSnapshot = next;
  for (const listener of listeners) {
    try {
      listener(next);
    } catch {
      // 订阅者异常不影响采样
    }
  }
}

/** 启动采集器；返回停止函数（多次调用引用计数，StrictMode 双挂载安全） */
export function startPerfMonitor(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  startCount += 1;
  if (startCount === 1) teardown = setup();
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    startCount = Math.max(0, startCount - 1);
    if (startCount === 0 && teardown) {
      const fn = teardown;
      teardown = null;
      fn();
      currentSnapshot = EMPTY_SNAPSHOT;
    }
  };
}

function collectEnvironment(): PerfEnvironment | null {
  if (typeof window === 'undefined') return null;
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    url: window.location.href,
    userAgent: nav.userAgent,
    viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 },
    language: nav.language,
    visibility: document.visibilityState,
    focused: typeof document.hasFocus === 'function' ? document.hasFocus() : false,
    hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    deviceMemoryGiB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
  };
}

function readHeap(): { used: number | null; total: number | null; limit: number | null } {
  const memory = (
    performance as Performance & {
      memory?: { usedJSHeapSize?: number; totalJSHeapSize?: number; jsHeapSizeLimit?: number };
    }
  ).memory;
  if (!memory) return { used: null, total: null, limit: null };
  const toMiB = (value: number | undefined) =>
    typeof value === 'number' && Number.isFinite(value) ? value / (1024 * 1024) : null;
  return {
    used: toMiB(memory.usedJSHeapSize),
    total: toMiB(memory.totalJSHeapSize),
    limit: toMiB(memory.jsHeapSizeLimit),
  };
}

type NavigationPart = Partial<Pick<WebVitals, 'ttfbMs' | 'domContentLoadedMs' | 'loadMs' | 'transferBytes'>>;

function readNavigation(): NavigationPart {
  try {
    const entries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    const nav = entries[0];
    if (nav) {
      const start = nav.startTime || 0;
      return {
        ttfbMs: nav.responseStart > 0 ? Math.max(0, nav.responseStart - start) : null,
        domContentLoadedMs: nav.domContentLoadedEventEnd > 0 ? Math.max(0, nav.domContentLoadedEventEnd - start) : null,
        loadMs: nav.loadEventEnd > 0 ? Math.max(0, nav.loadEventEnd - start) : null,
        transferBytes: typeof nav.transferSize === 'number' && nav.transferSize > 0 ? nav.transferSize : null,
      };
    }
    const legacy = performance.timing as PerformanceTiming | undefined;
    if (legacy && legacy.responseStart > 0) {
      const base = legacy.navigationStart;
      return {
        ttfbMs: Math.max(0, legacy.responseStart - base),
        domContentLoadedMs:
          legacy.domContentLoadedEventEnd > 0 ? Math.max(0, legacy.domContentLoadedEventEnd - base) : null,
        loadMs: legacy.loadEventEnd > 0 ? Math.max(0, legacy.loadEventEnd - base) : null,
        transferBytes: null,
      };
    }
  } catch {
    /* ignore */
  }
  return {};
}

function describeElement(el: Element | null | undefined): string | null {
  if (!el) return null;
  const tag = el.tagName ? el.tagName.toLowerCase() : 'node';
  const id = el.id ? `#${el.id}` : '';
  const rawClass = typeof el.className === 'string' ? el.className.trim() : '';
  const cls = rawClass ? `.${rawClass.split(/\s+/).slice(0, 2).join('.')}` : '';
  return `${tag}${id}${cls}`.slice(0, 80);
}

function safeStringify(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name || 'Error'}: ${value.message}`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function setup(): () => void {
  const cleanups: Array<() => void> = [];
  let alive = true;
  const startedAt = Date.now();

  const state = {
    frameTimes: [] as number[],
    windowStartPerf: performance.now(),
    heartbeatMax: 0,
    heartbeatSum: 0,
    heartbeatCount: 0,
    windowLongTaskCount: 0,
    windowLongTaskMs: 0,
    longTasks: [] as LongTaskRecord[],
    resources: [] as ResourceRecord[],
    vitals: createInitialVitals() as WebVitals,
    cls: 0,
    interactions: new Map<number, number>(),
    firstInputMs: null as number | null,
    errorCount: 0,
    preview: null as PreviewPerfReport | null,
    previewReadyEmitted: false,
    previewErrors: 0,
    previewEventAt: 0,
    frameEventAt: 0,
    activeStreams: 0,
    navEmitted: false,
  };

  const applyNavigation = () => {
    const part = readNavigation();
    state.vitals = { ...state.vitals, ...part };
    return part;
  };

  const maybeEmitNav = () => {
    const part = applyNavigation();
    if (!state.navEmitted && part.ttfbMs != null) {
      state.navEmitted = true;
      emitPerfEvent({
        channel: 'nav',
        name: 'navigation',
        status: 'ok',
        data: {
          ttfbMs: Math.round(part.ttfbMs),
          domContentLoadedMs: part.domContentLoadedMs != null ? Math.round(part.domContentLoadedMs) : null,
          loadMs: part.loadMs != null ? Math.round(part.loadMs) : null,
          transferBytes: part.transferBytes ?? null,
        },
      });
    }
  };
  maybeEmitNav();
  const onLoad = () => maybeEmitNav();
  window.addEventListener('load', onLoad);
  cleanups.push(() => window.removeEventListener('load', onLoad));

  // ─── PerformanceObserver ────────────────────────────────────────────────────
  const addObserver = (
    type: string,
    handler: (entries: PerformanceEntry[]) => void,
    extra?: Record<string, unknown>,
  ) => {
    if (typeof PerformanceObserver === 'undefined') return;
    try {
      const observer = new PerformanceObserver((list) => {
        if (alive) handler(list.getEntries());
      });
      observer.observe({ type, buffered: true, ...(extra ?? {}) } as PerformanceObserverInit);
      cleanups.push(() => {
        try {
          observer.disconnect();
        } catch {
          /* ignore */
        }
      });
    } catch {
      // 浏览器不支持该 entryType（如 Safari 的 longtask），静默跳过
    }
  };

  addObserver('longtask', (entries) => {
    for (const entry of entries) {
      const duration = entry.duration;
      if (!Number.isFinite(duration) || duration <= 0) continue;
      const record: LongTaskRecord = {
        startTime: entry.startTime,
        duration,
        ...(entry.name ? { name: entry.name } : {}),
      };
      state.longTasks.push(record);
      if (state.longTasks.length > MAX_LONG_TASKS) {
        state.longTasks.splice(0, state.longTasks.length - MAX_LONG_TASKS);
      }
      state.windowLongTaskCount += 1;
      state.windowLongTaskMs += duration;
      emitPerfEvent({
        channel: 'perf',
        name: 'longtask',
        status: 'info',
        durMs: Math.round(duration),
        data: { startTime: Math.round(entry.startTime), name: entry.name || 'self' },
      });
    }
  });

  addObserver('layout-shift', (entries) => {
    for (const entry of entries) {
      const e = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
      if (typeof e.value !== 'number' || !Number.isFinite(e.value)) continue;
      if (e.hadRecentInput) continue;
      state.cls += e.value;
    }
  });

  addObserver('largest-contentful-paint', (entries) => {
    const last = entries[entries.length - 1] as (PerformanceEntry & { element?: Element | null }) | undefined;
    if (!last) return;
    state.vitals.lcpMs = last.startTime;
    state.vitals.lcpElement = describeElement(last.element ?? null);
  });

  addObserver('paint', (entries) => {
    for (const entry of entries) {
      if (entry.name === 'first-contentful-paint') state.vitals.fcpMs = entry.startTime;
    }
  });

  addObserver(
    'event',
    (entries) => {
      for (const entry of entries) {
        const e = entry as PerformanceEntry & { interactionId?: number };
        const duration = e.duration;
        if (!Number.isFinite(duration)) continue;
        if (e.interactionId && e.interactionId > 0) {
          const prev = state.interactions.get(e.interactionId) ?? 0;
          if (duration > prev) state.interactions.set(e.interactionId, duration);
        } else if (entry.name === 'first-input') {
          if (state.firstInputMs == null || duration > state.firstInputMs) state.firstInputMs = duration;
        }
        if (duration >= 200) {
          emitPerfEvent({
            channel: 'perf',
            name: 'slow-interaction',
            status: 'info',
            durMs: Math.round(duration),
            data: { event: entry.name, interactionId: e.interactionId ?? 0 },
          });
        }
      }
    },
    { durationThreshold: 16 },
  );

  addObserver('resource', (entries) => {
    for (const entry of entries) {
      const e = entry as PerformanceResourceTiming;
      if (!Number.isFinite(e.startTime)) continue;
      state.resources.push({
        name: normalizeResourceName(e.name, window.location.origin),
        initiatorType: e.initiatorType || 'other',
        startTime: e.startTime,
        durationMs: Number.isFinite(e.duration) ? e.duration : 0,
        transferBytes: Number.isFinite(e.transferSize) ? e.transferSize : 0,
        decodedBytes: Number.isFinite(e.decodedBodySize) ? e.decodedBodySize : 0,
      });
    }
    if (state.resources.length > MAX_RESOURCES) {
      state.resources.splice(0, state.resources.length - MAX_RESOURCES);
    }
  });

  // ─── 错误捕获 ───────────────────────────────────────────────────────────────
  const onWindowError = (event: ErrorEvent) => {
    if (!alive) return;
    const target = event.target as (EventTarget & { tagName?: string; src?: string; href?: string }) | null;
    if (target && target.tagName) {
      const url = target.src || target.href || '';
      if (!url || url === 'about:blank') return;
      state.errorCount += 1;
      emitPerfEvent({
        channel: 'error',
        name: 'resource-error',
        status: 'error',
        data: {
          message: `资源加载失败: ${target.tagName} ${normalizeResourceName(url, window.location.origin, 160)}`.slice(
            0,
            500,
          ),
        },
      });
      return;
    }
    const message = event.message || 'Script error';
    if (/ResizeObserver loop/i.test(message)) return;
    state.errorCount += 1;
    const source = [event.filename, event.lineno, event.colno]
      .filter((v) => v !== undefined && v !== '' && v !== 0)
      .join(':');
    emitPerfEvent({
      channel: 'error',
      name: 'runtime-error',
      status: 'error',
      data: { message: message.slice(0, 500), source },
    });
  };
  window.addEventListener('error', onWindowError, true);
  cleanups.push(() => window.removeEventListener('error', onWindowError, true));

  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    if (!alive) return;
    const reason = event.reason;
    let message = 'Unhandled promise rejection';
    if (reason instanceof Error) message = `${reason.name || 'Error'}: ${reason.message}`;
    else if (typeof reason === 'string') message = reason;
    else if (reason && typeof reason === 'object') message = safeStringify(reason);
    if (/ResizeObserver loop/i.test(message)) return;
    state.errorCount += 1;
    emitPerfEvent({
      channel: 'error',
      name: 'unhandled-rejection',
      status: 'error',
      data: { message: message.slice(0, 500) },
    });
  };
  window.addEventListener('unhandledrejection', onUnhandledRejection);
  cleanups.push(() => window.removeEventListener('unhandledrejection', onUnhandledRejection));

  const originalConsoleError = console.error;
  const wrappedConsoleError = (...args: unknown[]) => {
    try {
      if (alive) {
        const message = args
          .map((arg) => (arg instanceof Error ? `${arg.name || 'Error'}: ${arg.message}` : safeStringify(arg)))
          .join(' ')
          .slice(0, 500);
        state.errorCount += 1;
        emitPerfEvent({ channel: 'error', name: 'console-error', status: 'error', data: { message } });
      }
    } catch {
      /* 采集失败不影响原始 console.error */
    }
    originalConsoleError.apply(console, args);
  };
  console.error = wrappedConsoleError;
  cleanups.push(() => {
    if (console.error === wrappedConsoleError) console.error = originalConsoleError;
  });

  // ─── fetch 包装（网络耗时 + 事件）────────────────────────────────────────────
  if (typeof window.fetch === 'function') {
    const originalFetch = window.fetch;
    const wrappedFetch = (async (
      input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1],
    ): Promise<Response> => {
      const method = (
        init?.method || (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
      ).toUpperCase();
      const rawUrl =
        typeof input === 'string'
          ? input
          : typeof URL !== 'undefined' && input instanceof URL
            ? input.href
            : input instanceof Request
              ? input.url
              : String(input);
      const url = normalizeResourceName(rawUrl, window.location.origin, 160);
      const started = performance.now();
      emitPerfEvent({ channel: 'network', name: 'fetch', status: 'start', data: { method, url } });
      try {
        const response = await originalFetch(input, init);
        const contentLength = Number(response.headers.get('content-length') ?? 0);
        emitPerfEvent({
          channel: 'network',
          name: 'fetch',
          status: response.ok ? 'ok' : 'error',
          durMs: Math.round(performance.now() - started),
          data: {
            method,
            url,
            status: response.status,
            ok: response.ok,
            bytes: Number.isFinite(contentLength) ? contentLength : 0,
          },
        });
        return response;
      } catch (error) {
        emitPerfEvent({
          channel: 'network',
          name: 'fetch',
          status: 'error',
          durMs: Math.round(performance.now() - started),
          data: { method, url, message: error instanceof Error ? error.message : String(error) },
        });
        throw error;
      }
    }) as typeof fetch;
    window.fetch = wrappedFetch;
    cleanups.push(() => {
      if (window.fetch === wrappedFetch) window.fetch = originalFetch;
    });
  }

  // ─── SSE 流活跃数（由 sse.ts 的 stream 事件驱动）──────────────────────────────
  const unsubscribeBus = subscribePerfEvents((event) => {
    if (event.channel !== 'stream' || event.name !== 'sse') return;
    if (event.status === 'start') state.activeStreams += 1;
    else if (event.status === 'ok' || event.status === 'error') {
      state.activeStreams = Math.max(0, state.activeStreams - 1);
    }
  });
  cleanups.push(unsubscribeBus);

  // ─── 预览 iframe 探针上报 ────────────────────────────────────────────────────
  const onMessage = (event: MessageEvent) => {
    if (!alive) return;
    const data = event.data as { __atoms?: unknown; type?: unknown; payload?: unknown } | null;
    if (!data || typeof data !== 'object' || data.__atoms !== 1 || data.type !== 'perf-report') return;
    const payload = normalizePreviewPayload(data.payload);
    if (!payload) return;
    const report = buildPreviewReport(payload, Date.now());
    state.preview = report;
    const now = Date.now();
    const previousErrors = state.previewErrors;
    state.previewErrors = report.errors;
    if (!state.previewReadyEmitted) {
      state.previewReadyEmitted = true;
      state.previewEventAt = now;
      emitPerfEvent({
        channel: 'preview',
        name: 'ready',
        status: 'ok',
        data: {
          path: report.path,
          fps: report.fps,
          longTaskCount: report.longTaskCount,
          errors: report.errors,
          domNodes: report.domNodes,
          loadMs: report.loadMs != null ? Math.round(report.loadMs) : null,
          resourceCount: report.resourceCount,
        },
      });
    } else if (report.errors > previousErrors) {
      state.previewEventAt = now;
      emitPerfEvent({
        channel: 'preview',
        name: 'errors',
        status: 'error',
        data: { path: report.path, errors: report.errors },
      });
    } else if (now - state.previewEventAt >= PREVIEW_EVENT_THROTTLE_MS) {
      state.previewEventAt = now;
      emitPerfEvent({
        channel: 'preview',
        name: 'sample',
        status: 'info',
        data: {
          path: report.path,
          fps: report.fps,
          p95FrameMs: Math.round(report.p95FrameMs * 10) / 10,
          longTaskCount: report.longTaskCount,
          domNodes: report.domNodes,
          errors: report.errors,
        },
      });
    }
  };
  window.addEventListener('message', onMessage);
  cleanups.push(() => window.removeEventListener('message', onMessage));

  // ─── rAF 帧采样 + 心跳 ──────────────────────────────────────────────────────
  let rafId = 0;
  const onFrame = (ts: number) => {
    if (!alive) return;
    state.frameTimes.push(ts);
    if (state.frameTimes.length > 2000) {
      state.frameTimes.splice(0, state.frameTimes.length - 2000);
    }
    rafId = requestAnimationFrame(onFrame);
  };
  const startFrames = () => {
    if (!rafId && document.visibilityState === 'visible') rafId = requestAnimationFrame(onFrame);
  };
  const stopFrames = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };
  startFrames();
  cleanups.push(stopFrames);

  let heartbeatLast = performance.now();
  const heartbeatTimer = window.setInterval(() => {
    if (!alive) return;
    const now = performance.now();
    if (document.visibilityState === 'visible') {
      const lag = now - heartbeatLast - HEARTBEAT_INTERVAL_MS;
      if (lag > 0 && lag < 5000) {
        if (lag > state.heartbeatMax) state.heartbeatMax = lag;
        state.heartbeatSum += lag;
        state.heartbeatCount += 1;
      }
    }
    heartbeatLast = now;
  }, HEARTBEAT_INTERVAL_MS);
  cleanups.push(() => window.clearInterval(heartbeatTimer));

  const onVisibility = () => {
    if (!alive) return;
    const now = performance.now();
    state.windowStartPerf = now;
    state.frameTimes = [];
    state.heartbeatMax = 0;
    state.heartbeatSum = 0;
    state.heartbeatCount = 0;
    state.windowLongTaskCount = 0;
    state.windowLongTaskMs = 0;
    heartbeatLast = now;
    if (document.visibilityState === 'visible') startFrames();
    else stopFrames();
  };
  document.addEventListener('visibilitychange', onVisibility);
  cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility));

  // ─── 500ms 采样窗口 → 快照 / 节流 frame 事件 ────────────────────────────────
  const tick = () => {
    if (!alive) return;
    const nowPerf = performance.now();
    const nowDate = Date.now();
    const visible = document.visibilityState === 'visible';
    const elapsed = Math.max(1, nowPerf - state.windowStartPerf);

    const frameStats = visible
      ? summarizeFrameTimestamps(state.frameTimes, elapsed)
      : summarizeFrameTimestamps([], elapsed);
    const heartbeatAvgMs = state.heartbeatCount > 0 ? state.heartbeatSum / state.heartbeatCount : 0;
    const heap = readHeap();
    const base: Omit<PerfSample, 'text'> = {
      at: nowDate,
      visible,
      ...frameStats,
      heartbeatMs: state.heartbeatMax,
      heartbeatAvgMs,
      longTaskCount: state.windowLongTaskCount,
      longTaskMs: state.windowLongTaskMs,
      domNodes: typeof document.getElementsByTagName === 'function' ? document.getElementsByTagName('*').length : 0,
      heapUsedMiB: heap.used,
      heapTotalMiB: heap.total,
      heapLimitMiB: heap.limit,
      dpr: window.devicePixelRatio || 1,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
    const sample: PerfSample = { ...base, text: perfSampleText(base) };

    state.windowStartPerf = nowPerf;
    state.frameTimes = [];
    state.heartbeatMax = 0;
    state.heartbeatSum = 0;
    state.heartbeatCount = 0;
    state.windowLongTaskCount = 0;
    state.windowLongTaskMs = 0;

    if (state.vitals.loadMs == null) applyNavigation();
    const interactionValues = [...state.interactions.values()];
    const worstInteraction = interactionValues.length > 0 ? Math.max(...interactionValues) : null;
    const vitals: WebVitals = {
      ...state.vitals,
      cls: state.cls,
      inpMs: worstInteraction ?? state.firstInputMs,
      interactionCount: state.interactions.size,
    };

    const previewFramePresent =
      typeof document.querySelector === 'function' && document.querySelector('iframe[src*="perf=1"]') !== null;
    if (!previewFramePresent) {
      if (state.preview) {
        state.preview = null;
        state.previewReadyEmitted = false;
        state.previewErrors = 0;
      }
    } else if (state.preview && nowDate - state.preview.receivedAt > PREVIEW_STALE_MS) {
      state.preview = null;
      state.previewReadyEmitted = false;
      state.previewErrors = 0;
    }

    publish({
      startedAt,
      sample,
      vitals,
      longTasks: summarizeLongTasks(state.longTasks),
      resources: summarizeResources(state.resources),
      preview: state.preview,
      environment: collectEnvironment(),
      errorCount: state.errorCount,
      activeStreams: state.activeStreams,
    });

    if (visible && nowDate - state.frameEventAt >= FRAME_EVENT_THROTTLE_MS) {
      state.frameEventAt = nowDate;
      emitPerfEvent({
        channel: 'perf',
        name: 'frame',
        status: 'info',
        data: {
          fps: sample.fps,
          avgFrameMs: Math.round(sample.avgFrameMs * 10) / 10,
          p95FrameMs: Math.round(sample.p95FrameMs * 10) / 10,
          jankFrames: sample.jankFrames,
          heartbeatMs: Math.round(sample.heartbeatMs * 10) / 10,
          longTaskCount: sample.longTaskCount,
          domNodes: sample.domNodes,
          heapUsedMiB: sample.heapUsedMiB != null ? Math.round(sample.heapUsedMiB) : null,
        },
      });
    }
  };
  const tickTimer = window.setInterval(tick, SAMPLE_WINDOW_MS);
  cleanups.push(() => window.clearInterval(tickTimer));

  return () => {
    alive = false;
    for (const cleanup of cleanups.splice(0).reverse()) {
      try {
        cleanup();
      } catch {
        /* ignore */
      }
    }
  };
}
