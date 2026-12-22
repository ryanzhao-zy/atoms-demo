/**
 * 产品埋点（ADR-005 · 精简版）— 纯函数层：
 * 只统计会消费 token 的用户动作（planning / build / replan / edit / heal）的 PV / UV。
 * 不依赖 Node API / process.env，可被服务端、客户端组件与 node --test 引用。
 */
import type { ActionAnalyticsResult, ActionAnalyticsRow } from '../store/types.ts';

export const DEFAULT_ANALYTICS_TZ_OFFSET_MINUTES = 480;

/** 消费 token 的动作（展示顺序固定） */
export const TOKEN_ACTIONS = ['planning', 'build', 'replan', 'edit', 'heal'] as const;
export type TokenAction = (typeof TOKEN_ACTIONS)[number];

export const TOKEN_ACTION_LABELS: Record<TokenAction, string> = {
  planning: '创建 / 规划',
  build: '批准计划并构建',
  replan: '重新规划',
  edit: '对话迭代',
  heal: '修复（手动 / 自动）',
};

export function isTokenAction(name: string): name is TokenAction {
  return (TOKEN_ACTIONS as readonly string[]).includes(name);
}

export function epochDayKey(epochDay: number): string {
  return new Date(epochDay * 86_400_000).toISOString().slice(0, 10);
}

/** 按指定时区偏移（分钟）计算 YYYY-MM-DD 自然日；offset=480 即北京时间 */
export function analyticsDayKey(now: number, offsetMinutes = 0): string {
  return epochDayKey(Math.floor((now + offsetMinutes * 60_000) / 86_400_000));
}

/** 统计窗口天数（夹在 1..90） */
export function analyticsRangeDays(days: number): number {
  const n = Math.trunc(Number.isFinite(days) ? days : 7);
  return Math.min(90, Math.max(1, n));
}

/** 区间起始自然日（含今天共 days 天） */
export function analyticsSinceDay(days: number, now: number, offsetMinutes = 0): string {
  const todayEpochDay = Math.floor((now + offsetMinutes * 60_000) / 86_400_000);
  return epochDayKey(todayEpochDay - (analyticsRangeDays(days) - 1));
}

export interface PvUv {
  pv: number;
  uv: number;
}

export interface TokenActionStat {
  action: TokenAction;
  today: PvUv;
  range: PvUv;
  total: PvUv;
}

export interface AnalyticsReport {
  days: number;
  today: string;
  sinceDay: string;
  tzOffsetMinutes: number;
  generatedAt: number;
  /** 5 类消费 token 动作，顺序固定，无数据补 0 */
  actions: TokenActionStat[];
  /** 跨动作去重后的合计（UV 不是各行 UV 相加） */
  total: { today: PvUv; range: PvUv; total: PvUv };
}

export interface BuildActionReportInput {
  days: number;
  now: number;
  tzOffsetMinutes: number;
  rows: ActionAnalyticsRow[];
  overall: ActionAnalyticsResult['overall'];
}

/** 纯函数：把存储层的聚合行整理为固定动作顺序的报告（无数据动作补 0） */
export function buildActionReport(input: BuildActionReportInput): AnalyticsReport {
  const days = analyticsRangeDays(input.days);
  const today = analyticsDayKey(input.now, input.tzOffsetMinutes);
  const sinceDay = analyticsSinceDay(days, input.now, input.tzOffsetMinutes);
  const byAction = new Map(input.rows.map((r) => [r.action, r]));
  const actions: TokenActionStat[] = TOKEN_ACTIONS.map((action) => {
    const row = byAction.get(action);
    return {
      action,
      today: { pv: row?.todayPv ?? 0, uv: row?.todayUv ?? 0 },
      range: { pv: row?.rangePv ?? 0, uv: row?.rangeUv ?? 0 },
      total: { pv: row?.totalPv ?? 0, uv: row?.totalUv ?? 0 },
    };
  });
  return {
    days,
    today,
    sinceDay,
    tzOffsetMinutes: input.tzOffsetMinutes,
    generatedAt: input.now,
    actions,
    total: {
      today: { pv: input.overall.todayPv, uv: input.overall.todayUv },
      range: { pv: input.overall.rangePv, uv: input.overall.rangeUv },
      total: { pv: input.overall.totalPv, uv: input.overall.totalUv },
    },
  };
}
