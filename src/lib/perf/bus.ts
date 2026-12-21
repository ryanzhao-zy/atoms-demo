import type {
  PerfChannel,
  PerfEvent,
  PerfExport,
  PerfStatus,
} from './types.ts';

/**
 * 前端性能调试总线（浏览器侧，默认关闭）。
 *
 * 设计约束（与参考工程 debugBus 对齐）：
 * - 关闭时 emit 只做一次布尔判断，生产链路零副作用；
 * - 只保留最近 600 条，避免长会话把内存吃满；
 * - 不引用 DOM / window（仅在 guarded 分支挂 window API），SSR 与 Node 测试可直接 import；
 * - 事件 data 必须是可 JSON 序列化的普通对象（页面导出时不再做深度清洗）。
 */

export const PERF_MAX_EVENTS = 600;
const MAX_EVENTS = PERF_MAX_EVENTS;
/** 连续 frame 采样事件的最小间隔 */
export const PERF_FRAME_EVENT_INTERVAL_MS = 1000;

const CHANNELS: readonly PerfChannel[] = ['perf', 'network', 'stream', 'preview', 'error', 'nav', 'debug'];
const STATUSES: readonly PerfStatus[] = ['start', 'ok', 'error', 'skip', 'info'];

let enabled = false;
let runId = newRunId();
let seq = 0;
let lastFrameEventAt = 0;
const events: PerfEvent[] = [];
const listeners = new Set<(event: PerfEvent) => void>();

function newRunId(): string {
  return `perf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function setPerfDebugEnabled(value: boolean): void {
  enabled = value;
  if (typeof window === 'undefined') return;
  const host = window as unknown as { __NUCLEUS_PERF__?: PerfDebugApi };
  if (value) {
    host.__NUCLEUS_PERF__ = {
      setPerfDebugEnabled,
      startPerfRun,
      getPerfEvents,
      exportPerfJson,
      importPerfJson,
      clearPerfEvents,
      emitPerfEvent,
    };
  } else {
    delete host.__NUCLEUS_PERF__;
  }
}

export function isPerfDebugEnabled(): boolean {
  return enabled;
}

/** 开始一轮新的调试记录（清空环并换 runId） */
export function startPerfRun(label?: string): string {
  runId = newRunId();
  seq = 0;
  events.length = 0;
  lastFrameEventAt = 0;
  emitPerfEvent({ channel: 'debug', name: 'run-start', status: 'info', data: { label } });
  return runId;
}

export function currentPerfRunId(): string {
  return runId;
}

export type EmitPerfInput = Omit<PerfEvent, 'id' | 'runId' | 'at'>;

/** 写入一条事件；未开启时返回 undefined，调用方无需分支 */
export function emitPerfEvent(input: EmitPerfInput): PerfEvent | undefined {
  if (!enabled) return undefined;
  const event: PerfEvent = {
    ...input,
    id: `${runId}:${seq++}`,
    runId,
    at: Date.now(),
  };
  events.push(event);
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // 订阅者异常不能影响主链路
    }
  }
  return event;
}

export function subscribePerfEvents(listener: (event: PerfEvent) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPerfEvents(): readonly PerfEvent[] {
  return events;
}

export function clearPerfEvents(): void {
  events.length = 0;
  seq = 0;
  lastFrameEventAt = 0;
}

/** 最近一条满足条件的事件 */
export function latestPerfEvent(predicate: (event: PerfEvent) => boolean): PerfEvent | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event && predicate(event)) return event;
  }
  return undefined;
}

export function exportPerfJson(): string {
  const payload: PerfExport = {
    version: 1,
    exportedAt: Date.now(),
    runId,
    events: [...events],
  };
  return JSON.stringify(
    payload,
    (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
    2,
  );
}

function isPerfChannel(value: unknown): value is PerfChannel {
  return typeof value === 'string' && (CHANNELS as readonly string[]).includes(value);
}

function isPerfStatus(value: unknown): value is PerfStatus {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value);
}

/** 导入外部 JSON；成功时替换当前环并返回事件（订阅者不会被逐条通知） */
export function importPerfJson(raw: string): PerfEvent[] {
  const parsed = JSON.parse(raw) as Partial<PerfExport>;
  if (!parsed || !Array.isArray(parsed.events)) {
    throw new Error('不是有效的前端性能记录：缺少 events 数组');
  }
  events.length = 0;
  for (const item of parsed.events) {
    if (!item || typeof item !== 'object') continue;
    const event = item as Partial<PerfEvent>;
    if (typeof event.channel !== 'string' || typeof event.name !== 'string') continue;
    if (!isPerfChannel(event.channel)) continue;
    events.push({
      ...event,
      id: typeof event.id === 'string' ? event.id : `${runId}:${seq++}`,
      runId: typeof event.runId === 'string' ? event.runId : runId,
      at: typeof event.at === 'number' && Number.isFinite(event.at) ? event.at : Date.now(),
      name: event.name,
      channel: event.channel,
      status: isPerfStatus(event.status) ? event.status : 'info',
      ...(typeof event.phase === 'string' ? { phase: event.phase } : {}),
      ...(typeof event.durMs === 'number' && Number.isFinite(event.durMs) ? { durMs: event.durMs } : {}),
      ...(event.data && typeof event.data === 'object' ? { data: event.data } : {}),
    });
  }
  if (typeof parsed.runId === 'string' && parsed.runId) runId = parsed.runId;
  seq = events.length;
  return [...events];
}

/** 包一段异步工作：自动发 start / ok / error + 耗时 */
export async function withPerfSpan<T>(
  channel: PerfChannel,
  name: string,
  fn: () => Promise<T>,
  data?: Record<string, unknown>,
): Promise<T> {
  const started = nowMs();
  emitPerfEvent({ channel, name, status: 'start', data });
  try {
    const result = await fn();
    emitPerfEvent({ channel, name, status: 'ok', durMs: nowMs() - started, data });
    return result;
  } catch (error) {
    emitPerfEvent({
      channel,
      name,
      status: 'error',
      durMs: nowMs() - started,
      data: {
        ...data,
        message: error instanceof Error ? error.message : String(error),
      },
    });
    throw error;
  }
}

/** 帧事件节流：每窗口调用，只有开启调试且超过间隔才写 */
export function emitFrameEvent(
  channel: PerfChannel,
  name: string,
  phase: string | undefined,
  data: Record<string, unknown>,
): void {
  if (!enabled) return;
  const now = nowMs();
  if (now - lastFrameEventAt < PERF_FRAME_EVENT_INTERVAL_MS) return;
  lastFrameEventAt = now;
  emitPerfEvent({ channel, name, status: 'info', ...(phase ? { phase } : {}), data });
}

export interface PerfDebugApi {
  setPerfDebugEnabled: typeof setPerfDebugEnabled;
  startPerfRun: typeof startPerfRun;
  getPerfEvents: typeof getPerfEvents;
  exportPerfJson: typeof exportPerfJson;
  importPerfJson: typeof importPerfJson;
  clearPerfEvents: typeof clearPerfEvents;
  emitPerfEvent: typeof emitPerfEvent;
}
