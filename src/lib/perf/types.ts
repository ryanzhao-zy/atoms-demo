/**
 * Web 性能调试的共享类型（浏览器采集器、调试总线、事故包与 UI 共用）。
 *
 * 与参考工程 ai3d-lab-demo 的 3D 视口性能不同，Nucleus 是普通 Web 应用：
 * 这里观测的是 rAF 帧率 / 主线程心跳延迟 / 长任务 / Core Web Vitals /
 * 资源耗时 / 内存与 DOM，以及预览 iframe（生成的应用本身）上报的性能指标。
 */

export type PerfChannel = 'perf' | 'network' | 'stream' | 'preview' | 'error' | 'nav' | 'debug';
export type PerfStatus = 'start' | 'ok' | 'error' | 'skip' | 'info';

export interface PerfEvent {
  /** 环内唯一（runId:seq），导出后仍可定位 */
  id: string;
  runId: string;
  /** 毫秒时间戳（Date.now） */
  at: number;
  channel: PerfChannel;
  name: string;
  status: PerfStatus;
  phase?: string;
  durMs?: number;
  data?: Record<string, unknown>;
}

export interface PerfExport {
  version: 1;
  exportedAt: number;
  runId: string;
  events: PerfEvent[];
}

export interface FrameWindowStats {
  /** 采样窗口内 rAF 回调次数 */
  frames: number;
  windowMs: number;
  fps: number;
  avgFrameMs: number;
  p95FrameMs: number;
  maxFrameMs: number;
  /** 帧间隔 > 25ms（60fps 的 1.5 倍）的次数 */
  droppedFrames: number;
  /** 帧间隔 > 50ms 的次数 */
  jankFrames: number;
  /** p95 帧间隔占 60fps 单帧预算（16.67ms）的百分比 */
  budgetPct: number;
}

/** 0.5s 实时窗口采样（PerformanceTab / 事件时间线 / 复制文本共用） */
export interface PerfSample extends FrameWindowStats {
  at: number;
  /** 标签页是否可见；不可见时 rAF 暂停，fps 为 0 */
  visible: boolean;
  /** 窗口内 250ms 心跳定时器的最大延迟（ms） */
  heartbeatMs: number;
  heartbeatAvgMs: number;
  /** 本窗口新增长任务 */
  longTaskCount: number;
  longTaskMs: number;
  domNodes: number;
  heapUsedMiB: number | null;
  heapTotalMiB: number | null;
  heapLimitMiB: number | null;
  dpr: number;
  viewportWidth: number;
  viewportHeight: number;
  /** 单行摘要文本（复制 / A/B 对比用） */
  text: string;
}

export interface LongTaskRecord {
  startTime: number;
  duration: number;
  name?: string;
}

export interface LongTaskSummary {
  count: number;
  totalMs: number;
  maxMs: number;
  /** Σ max(0, 长任务 - 50ms)，主线程阻塞时间近似（TBT 口径） */
  blockingMs: number;
  /** 最近若干条（按时间顺序） */
  recent: LongTaskRecord[];
}

export type VitalKey = 'lcp' | 'cls' | 'inp' | 'fcp' | 'ttfb';
export type VitalRating = 'good' | 'needs-improvement' | 'poor';

export interface WebVitals {
  ttfbMs: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  lcpElement: string | null;
  /** 累计布局偏移；无 shift 时为 0 */
  cls: number | null;
  /** 最大交互延迟（Event Timing interactionId 分组最大值，INP 近似） */
  inpMs: number | null;
  interactionCount: number;
  domContentLoadedMs: number | null;
  loadMs: number | null;
  /** 文档自身传输字节数（Navigation Timing transferSize） */
  transferBytes: number | null;
}

export interface ResourceRecord {
  name: string;
  initiatorType: string;
  startTime: number;
  durationMs: number;
  transferBytes: number;
  decodedBytes: number;
}

export interface ResourceTypeSummary {
  type: string;
  count: number;
  transferBytes: number;
  durationMs: number;
}

export interface ResourceSummary {
  count: number;
  transferBytes: number;
  decodedBytes: number;
  byType: ResourceTypeSummary[];
  slowest: ResourceRecord[];
}

/** 预览 iframe 内探针上报的原始载荷（postMessage） */
export interface PreviewPerfPayload {
  ts: number;
  path: string;
  title: string;
  fps: number;
  frames: number;
  windowMs: number;
  avgFrameMs: number;
  p95FrameMs: number;
  maxFrameMs: number;
  jankFrames: number;
  heartbeatMs: number;
  heartbeatAvgMs: number;
  longTaskCount: number;
  longTaskMs: number;
  longTaskMaxMs: number;
  errors: number;
  domNodes: number;
  heapUsedMiB: number | null;
  ttfbMs: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  cls: number | null;
  loadMs: number | null;
  resourceCount: number;
  transferBytes: number;
  dpr: number;
  viewportWidth: number;
  viewportHeight: number;
  visibility: string;
}

export interface PreviewPerfReport extends PreviewPerfPayload {
  receivedAt: number;
  text: string;
}

export interface PerfEnvironment {
  url: string;
  userAgent: string;
  viewport: { width: number; height: number; dpr: number };
  language: string;
  visibility: string;
  focused: boolean;
  hardwareConcurrency: number | null;
  deviceMemoryGiB: number | null;
}

export interface PerfSnapshot {
  startedAt: number;
  sample: PerfSample | null;
  vitals: WebVitals;
  longTasks: LongTaskSummary;
  resources: ResourceSummary;
  preview: PreviewPerfReport | null;
  environment: PerfEnvironment | null;
  /** 本页捕获到的运行时错误数（window error / rejection / console.error） */
  errorCount: number;
  /** 进行中的 SSE 流数量（来自 stream 事件） */
  activeStreams: number;
}
