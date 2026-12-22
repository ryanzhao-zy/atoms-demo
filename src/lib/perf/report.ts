import type { PerfEnvironment, PerfEvent, PerfSnapshot, WebVitals } from './types.ts';
import { formatBytes, formatMs, formatNumber, formatTime } from './metrics.ts';

/**
 * 前端性能「事故包」：一份自带上下文的现场快照。
 *
 * 与 raw 事件导出（bus.exportPerfJson）的区别：
 * - raw 只有事件，且混有节流的 frame 采样；
 * - 事故包把「摘要 + 环境 + 实时采样 + Vitals + 长任务 + 资源 + 预览 iframe 指标 + 事件」
 *   放在一个 JSON 里，粘到工单/群里不用再问上下文。
 *
 * 纯函数、不读 DOM：环境与快照由调用方采集，Node 测试可直接构造。
 */

export const PERF_INCIDENT_KIND = 'nucleus-frontend-perf-incident';
export const PERF_INCIDENT_SCHEMA_VERSION = 1;
export const PERF_INCIDENT_MAX_EVENTS = 400;

export interface PerfIncidentEventStats {
  total: number;
  included: number;
  framesOmitted: number;
  capped: boolean;
}

export interface PerfIncidentBundle {
  kind: typeof PERF_INCIDENT_KIND;
  schemaVersion: number;
  exportedAt: number;
  runId: string;
  /** 粘到工单/群里的多行摘要 */
  summary: string;
  environment: PerfEnvironment | null;
  sample: PerfSnapshot['sample'];
  vitals: WebVitals;
  longTasks: PerfSnapshot['longTasks'];
  resources: PerfSnapshot['resources'];
  preview: PerfSnapshot['preview'];
  context: Record<string, unknown> | null;
  /** 默认剔除 frame；被截断时保留最新 maxEvents 条 */
  events: PerfEvent[];
  eventStats: PerfIncidentEventStats;
}

export interface BuildPerfIncidentInput {
  events: readonly PerfEvent[];
  runId: string;
  snapshot: PerfSnapshot;
  context?: Record<string, unknown> | null;
  exportedAt?: number;
  includeFrames?: boolean;
  maxEvents?: number;
}

export interface BuildPerfSummaryInput {
  exportedAt: number;
  runId: string;
  snapshot: PerfSnapshot;
  context?: Record<string, unknown> | null;
  events: readonly PerfEvent[];
}

function fmtVital(value: number | null, digits = 0): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return digits > 0 ? value.toFixed(digits) : formatMs(value);
}

function formatEnvironment(env: PerfEnvironment | null): string[] {
  if (!env) return ['页面: —', '视口: —'];
  return [
    `页面: ${env.url} · ${env.visibility}${env.focused ? '/focused' : '/blurred'}`,
    `视口: ${env.viewport.width}x${env.viewport.height} @${env.viewport.dpr.toFixed(2)} · CPU ${
      env.hardwareConcurrency ?? '—'
    } 核 · 内存 ${env.deviceMemoryGiB != null ? `${env.deviceMemoryGiB} GiB` : '—'}`,
  ];
}

function formatEventsTail(events: readonly PerfEvent[]): string {
  const rows = events.filter((event) => !(event.channel === 'perf' && event.name === 'frame')).slice(-5);
  if (rows.length === 0) return '无';
  return rows
    .map((event) => {
      const dur = event.durMs !== undefined ? ` ${formatMs(event.durMs)}` : '';
      return `${formatTime(event.at)} ${event.channel}/${event.name}(${event.status})${dur}`;
    })
    .join(' | ');
}

/** 生成可粘贴到工单 / 群聊的多行摘要 */
export function buildPerfSummary(input: BuildPerfSummaryInput): string {
  const { exportedAt, runId, snapshot, context, events } = input;
  const { sample, vitals, longTasks, resources, preview, environment } = snapshot;
  const time = new Date(exportedAt).toLocaleString('zh-CN', { hour12: false });
  const lines: string[] = [`Nucleus 前端性能事故包 · ${runId} · ${time}`, ...formatEnvironment(environment)];

  if (sample) {
    lines.push(
      `实时采样: ${sample.visible ? `${sample.fps} fps` : '后台暂停'} · avg ${sample.avgFrameMs.toFixed(1)}ms p95 ${sample.p95FrameMs.toFixed(
        1,
      )}ms max ${sample.maxFrameMs.toFixed(1)}ms · 掉帧 ${sample.droppedFrames} 长帧 ${sample.jankFrames} · 60fps 预算 ${sample.budgetPct.toFixed(
        0,
      )}% · 心跳 ${formatMs(sample.heartbeatMs)}`,
    );
    const heap =
      sample.heapUsedMiB != null
        ? `heap ${sample.heapUsedMiB.toFixed(0)} MiB${
            sample.heapTotalMiB != null && sample.heapLimitMiB != null
              ? ` (total ${sample.heapTotalMiB.toFixed(0)} / limit ${sample.heapLimitMiB.toFixed(0)})`
              : ''
          }`
        : 'heap 不可用';
    lines.push(`内存/DOM: ${heap} · 节点 ${formatNumber(sample.domNodes)}`);
  } else {
    lines.push('实时采样: 等待首个采样窗口');
  }

  lines.push(
    `长任务: ${longTasks.count} 次 / ${formatMs(longTasks.totalMs)} · 最长 ${formatMs(longTasks.maxMs)} · 阻塞 ${formatMs(
      longTasks.blockingMs,
    )}`,
  );
  lines.push(
    `核心指标: LCP ${fmtVital(vitals.lcpMs)} · CLS ${fmtVital(vitals.cls, 3)} · INP≈ ${fmtVital(
      vitals.inpMs,
    )} · FCP ${fmtVital(vitals.fcpMs)} · TTFB ${fmtVital(vitals.ttfbMs)}${vitals.lcpElement ? ` · LCP 元素 ${vitals.lcpElement}` : ''}`,
  );
  lines.push(
    `加载: DCL ${fmtVital(vitals.domContentLoadedMs)} · load ${fmtVital(vitals.loadMs)} · 文档传输 ${formatBytes(
      vitals.transferBytes,
    )} · 交互 ${vitals.interactionCount} 次`,
  );
  lines.push(
    `资源: ${resources.count} 个 · 传输 ${formatBytes(resources.transferBytes)} · 解码 ${formatBytes(resources.decodedBytes)}`,
  );
  lines.push(`预览 iframe: ${preview ? preview.text : '无'}`);
  if (context) {
    let json = '';
    try {
      json = JSON.stringify(context);
    } catch {
      json = String(context);
    }
    if (json.length > 300) json = `${json.slice(0, 299)}…`;
    lines.push(`上下文: ${json}`);
  }
  lines.push(`最近事件: ${formatEventsTail(events)}`);
  return lines.join('\n');
}

export function buildPerfIncidentBundle(input: BuildPerfIncidentInput): PerfIncidentBundle {
  const exportedAt = input.exportedAt ?? Date.now();
  const includeFrames = input.includeFrames === true;
  const maxEvents = Math.max(1, Math.floor(input.maxEvents ?? PERF_INCIDENT_MAX_EVENTS));

  const isFrame = (event: PerfEvent) => event.channel === 'perf' && event.name === 'frame';
  let framesOmitted = 0;
  const candidate: PerfEvent[] = [];
  for (const event of input.events) {
    if (!includeFrames && isFrame(event)) {
      framesOmitted += 1;
      continue;
    }
    candidate.push(event);
  }
  const capped = candidate.length > maxEvents;
  const events = capped ? candidate.slice(candidate.length - maxEvents) : candidate;
  const context = input.context ?? null;

  const summary = buildPerfSummary({
    exportedAt,
    runId: input.runId,
    snapshot: input.snapshot,
    context,
    events,
  });

  return {
    kind: PERF_INCIDENT_KIND,
    schemaVersion: PERF_INCIDENT_SCHEMA_VERSION,
    exportedAt,
    runId: input.runId,
    summary,
    environment: input.snapshot.environment,
    sample: input.snapshot.sample,
    vitals: input.snapshot.vitals,
    longTasks: input.snapshot.longTasks,
    resources: input.snapshot.resources,
    preview: input.snapshot.preview,
    context,
    events,
    eventStats: {
      total: input.events.length,
      included: events.length,
      framesOmitted,
      capped,
    },
  };
}
