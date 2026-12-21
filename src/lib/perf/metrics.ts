import type {
  FrameWindowStats,
  LongTaskRecord,
  LongTaskSummary,
  PerfSample,
  PreviewPerfPayload,
  PreviewPerfReport,
  ResourceRecord,
  ResourceSummary,
  ResourceTypeSummary,
  VitalKey,
  VitalRating,
  WebVitals,
} from './types.ts';

/** 60fps 单帧预算（ms） */
export const FRAME_BUDGET_60_MS = 1000 / 60;
/** 帧间隔超过 25ms 视为掉帧 */
export const DROPPED_FRAME_MS = 25;
/** 帧间隔超过 50ms 视为长帧 / 卡顿 */
export const JANK_FRAME_MS = 50;

export const VITAL_THRESHOLDS: Record<VitalKey, { good: number; poor: number }> = {
  lcp: { good: 2500, poor: 4000 },
  cls: { good: 0.1, poor: 0.25 },
  inp: { good: 200, poor: 500 },
  fcp: { good: 1800, poor: 3000 },
  ttfb: { good: 800, poor: 1800 },
};

// ─── 格式化（纯函数，UI 与摘要共用）───────────────────────────────────────────

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  if (ms >= 100) return `${Math.round(ms)} ms`;
  return `${ms.toFixed(1)} ms`;
}

export function formatNumber(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatTime(at: number): string {
  return new Date(at).toLocaleTimeString('zh-CN', { hour12: false });
}

// ─── 帧率 / 长任务 / 资源统计 ─────────────────────────────────────────────────

/** 百分位（最近秩法；空数组返回 0；越界输入夹紧到 [0, 1]） */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const clamped = Math.min(1, Math.max(0, Number.isFinite(p) ? p : 0));
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(clamped * sorted.length) - 1));
  return sorted[index] ?? 0;
}

/** 由窗口内的 rAF 回调时间戳（performance.now 同源）计算帧率与帧耗时统计 */
export function summarizeFrameTimestamps(
  timestamps: readonly number[],
  windowMs: number,
): FrameWindowStats {
  const frames = timestamps.length;
  const intervals: number[] = [];
  for (let i = 1; i < frames; i++) {
    const delta = (timestamps[i] ?? 0) - (timestamps[i - 1] ?? 0);
    if (Number.isFinite(delta) && delta > 0) intervals.push(delta);
  }
  const safeWindow = Number.isFinite(windowMs) && windowMs > 0 ? windowMs : 0;
  const fps = safeWindow > 0 ? Math.round((frames * 1000) / safeWindow) : 0;
  const avgFrameMs = intervals.length > 0 ? intervals.reduce((a, b) => a + b, 0) / intervals.length : 0;
  const p95FrameMs = percentile(intervals, 0.95);
  let maxFrameMs = 0;
  let droppedFrames = 0;
  let jankFrames = 0;
  for (const delta of intervals) {
    if (delta > maxFrameMs) maxFrameMs = delta;
    if (delta > DROPPED_FRAME_MS) droppedFrames += 1;
    if (delta > JANK_FRAME_MS) jankFrames += 1;
  }
  const budgetPct = p95FrameMs > 0 ? (p95FrameMs / FRAME_BUDGET_60_MS) * 100 : 0;
  return {
    frames,
    windowMs: safeWindow,
    fps,
    avgFrameMs,
    p95FrameMs,
    maxFrameMs,
    droppedFrames,
    jankFrames,
    budgetPct,
  };
}

export function perfSampleText(sample: Omit<PerfSample, 'text'>): string {
  const fps = sample.visible ? `${sample.fps} fps` : 'paused(hidden)';
  const heap = sample.heapUsedMiB != null ? `heap ${sample.heapUsedMiB.toFixed(0)}MiB` : 'heap n/a';
  return (
    `${fps} · frame avg ${sample.avgFrameMs.toFixed(1)}ms p95 ${sample.p95FrameMs.toFixed(1)}ms max ${sample.maxFrameMs.toFixed(1)}ms` +
    ` · budget ${sample.budgetPct.toFixed(0)}% · drop ${sample.droppedFrames} jank ${sample.jankFrames}` +
    ` · heartbeat ${sample.heartbeatMs.toFixed(1)}ms` +
    ` · longtasks ${sample.longTaskCount}/${sample.longTaskMs.toFixed(0)}ms` +
    ` · dom ${sample.domNodes} · ${heap} · dpr ${sample.dpr.toFixed(2)} · ${sample.viewportWidth}x${sample.viewportHeight}`
  );
}

export function summarizeLongTasks(records: readonly LongTaskRecord[], maxRecent = 20): LongTaskSummary {
  let totalMs = 0;
  let maxMs = 0;
  let blockingMs = 0;
  for (const record of records) {
    const duration = Number.isFinite(record.duration) && record.duration > 0 ? record.duration : 0;
    totalMs += duration;
    if (duration > maxMs) maxMs = duration;
    if (duration > JANK_FRAME_MS) blockingMs += duration - JANK_FRAME_MS;
  }
  const recent = records.length > maxRecent ? records.slice(records.length - maxRecent) : [...records];
  return { count: records.length, totalMs, maxMs, blockingMs, recent };
}

/** 把资源 URL 缩短为便于阅读的 pathname（同源去掉 origin；data/blob 折叠） */
export function normalizeResourceName(url: string, origin?: string, maxLen = 72): string {
  let name = url;
  if (name.startsWith('data:')) {
    name = 'data:…';
  } else if (name.startsWith('blob:')) {
    name = `blob:…${name.slice(-8)}`;
  } else if (origin && (name === origin || name.startsWith(`${origin}/`))) {
    name = name.slice(origin.length) || '/';
  } else {
    try {
      const parsed = new URL(url, 'http://local.invalid');
      name = parsed.origin === 'http://local.invalid'
        ? `${parsed.pathname}${parsed.search}`
        : `${parsed.host}${parsed.pathname}${parsed.search}`;
    } catch {
      /* 保留原始字符串 */
    }
  }
  return name.length > maxLen ? `${name.slice(0, Math.max(0, maxLen - 1))}…` : name;
}

export function summarizeResources(records: readonly ResourceRecord[], topN = 5): ResourceSummary {
  let transferBytes = 0;
  let decodedBytes = 0;
  const byType = new Map<string, ResourceTypeSummary>();
  for (const record of records) {
    const transfer = Number.isFinite(record.transferBytes) && record.transferBytes > 0 ? record.transferBytes : 0;
    const decoded = Number.isFinite(record.decodedBytes) && record.decodedBytes > 0 ? record.decodedBytes : 0;
    const duration = Number.isFinite(record.durationMs) && record.durationMs > 0 ? record.durationMs : 0;
    transferBytes += transfer;
    decodedBytes += decoded;
    const type = record.initiatorType || 'other';
    const current = byType.get(type) ?? { type, count: 0, transferBytes: 0, durationMs: 0 };
    current.count += 1;
    current.transferBytes += transfer;
    current.durationMs += duration;
    byType.set(type, current);
  }
  const slowest = [...records]
    .sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0))
    .slice(0, Math.max(0, topN));
  return {
    count: records.length,
    transferBytes,
    decodedBytes,
    byType: [...byType.values()].sort(
      (a, b) => b.transferBytes - a.transferBytes || b.durationMs - a.durationMs,
    ),
    slowest,
  };
}

// ─── Core Web Vitals ──────────────────────────────────────────────────────────

export function createInitialVitals(): WebVitals {
  return {
    ttfbMs: null,
    fcpMs: null,
    lcpMs: null,
    lcpElement: null,
    cls: null,
    inpMs: null,
    interactionCount: 0,
    domContentLoadedMs: null,
    loadMs: null,
    transferBytes: null,
  };
}

export function rateVital(key: VitalKey, value: number): VitalRating {
  const thresholds = VITAL_THRESHOLDS[key];
  if (value <= thresholds.good) return 'good';
  if (value <= thresholds.poor) return 'needs-improvement';
  return 'poor';
}

export function rateVitalOrNull(key: VitalKey, value: number | null | undefined): VitalRating | null {
  if (value == null || !Number.isFinite(value)) return null;
  return rateVital(key, value);
}

// ─── 预览 iframe 上报载荷（postMessage 属于不可信输入，必须校验）──────────────

function toFinite(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function toNonNegative(value: unknown, fallback = 0): number {
  const n = toFinite(value, fallback);
  return n < 0 ? 0 : n;
}

function toOptionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function normalizePreviewPayload(raw: unknown): PreviewPerfPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.path !== 'string' || typeof r.ts !== 'number' || !Number.isFinite(r.ts)) return null;
  const heap = toOptionalNumber(r.heapUsedMiB);
  const dpr = toNonNegative(r.dpr, 1);
  return {
    ts: r.ts,
    path: r.path.slice(0, 200),
    title: typeof r.title === 'string' ? r.title.slice(0, 200) : '',
    fps: toNonNegative(r.fps),
    frames: toNonNegative(r.frames),
    windowMs: toNonNegative(r.windowMs),
    avgFrameMs: toNonNegative(r.avgFrameMs),
    p95FrameMs: toNonNegative(r.p95FrameMs),
    maxFrameMs: toNonNegative(r.maxFrameMs),
    jankFrames: toNonNegative(r.jankFrames),
    heartbeatMs: toNonNegative(r.heartbeatMs),
    heartbeatAvgMs: toNonNegative(r.heartbeatAvgMs),
    longTaskCount: toNonNegative(r.longTaskCount),
    longTaskMs: toNonNegative(r.longTaskMs),
    longTaskMaxMs: toNonNegative(r.longTaskMaxMs),
    errors: toNonNegative(r.errors),
    domNodes: toNonNegative(r.domNodes),
    heapUsedMiB: heap != null && heap >= 0 ? heap : null,
    ttfbMs: toOptionalNumber(r.ttfbMs),
    fcpMs: toOptionalNumber(r.fcpMs),
    lcpMs: toOptionalNumber(r.lcpMs),
    cls: toOptionalNumber(r.cls),
    loadMs: toOptionalNumber(r.loadMs),
    resourceCount: toNonNegative(r.resourceCount),
    transferBytes: toNonNegative(r.transferBytes),
    dpr: dpr > 0 ? dpr : 1,
    viewportWidth: toNonNegative(r.viewportWidth),
    viewportHeight: toNonNegative(r.viewportHeight),
    visibility: typeof r.visibility === 'string' ? r.visibility.slice(0, 20) : 'visible',
  };
}

export function previewReportText(report: PreviewPerfPayload): string {
  const fps = report.visibility === 'hidden' ? 'paused(hidden)' : `${report.fps} fps`;
  const heap = report.heapUsedMiB != null ? ` · heap ${report.heapUsedMiB.toFixed(0)}MiB` : '';
  return (
    `preview ${report.path} · ${fps} · frame p95 ${report.p95FrameMs.toFixed(1)}ms · jank ${report.jankFrames}` +
    ` · heartbeat ${report.heartbeatMs.toFixed(1)}ms` +
    ` · longtasks ${report.longTaskCount}/${report.longTaskMs.toFixed(0)}ms · errors ${report.errors}` +
    ` · dom ${report.domNodes} · load ${formatMs(report.loadMs)} · resources ${report.resourceCount}/${formatBytes(report.transferBytes)}` +
    `${heap} · ${report.viewportWidth}x${report.viewportHeight}@${report.dpr.toFixed(2)}`
  );
}

export function buildPreviewReport(payload: PreviewPerfPayload, receivedAt: number): PreviewPerfReport {
  return { ...payload, receivedAt, text: previewReportText(payload) };
}
