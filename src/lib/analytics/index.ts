/**
 * 产品埋点（ADR-005 · 精简版）— 服务端装配层：
 *  - recordTokenAction：在消费 token 的动作被接受时记一条（PV +1，UV 按 owner 去重；种子项目跳过）
 *  - getAnalyticsReport：管理端按动作聚合 今日 / 区间 / 累计 的 PV / UV
 * 不依赖前端 SDK、页面浏览或额外 cookie：UV 直接使用既有匿名 owner cookie。
 */
import type { Store } from '../store/types.ts';
import {
  DEFAULT_ANALYTICS_TZ_OFFSET_MINUTES,
  TOKEN_ACTIONS,
  analyticsDayKey,
  analyticsRangeDays,
  analyticsSinceDay,
  buildActionReport,
  type AnalyticsReport,
  type TokenAction,
} from './core.ts';

export * from './core.ts';

/** 分析时区偏移（分钟）；默认 UTC+8（480），可按部署环境覆盖 */
export function analyticsTzOffsetMinutes(): number {
  const raw = (process.env.ANALYTICS_TZ_OFFSET_MINUTES ?? '').trim();
  if (!raw) return DEFAULT_ANALYTICS_TZ_OFFSET_MINUTES;
  const n = Number(raw);
  if (!Number.isFinite(n) || Math.abs(n) > 14 * 60) return DEFAULT_ANALYTICS_TZ_OFFSET_MINUTES;
  return Math.trunc(n);
}

/** 埋点保留时长（默认 180 天，由 reaper 惰性清理） */
export function analyticsRetentionMs(): number {
  const raw = (process.env.ANALYTICS_RETENTION_DAYS ?? '').trim();
  const days = raw && Number.isFinite(Number(raw)) && Number(raw) > 0 ? Math.min(3650, Number(raw)) : 180;
  return Math.trunc(days * 86_400_000);
}

export interface RecordTokenActionOpts {
  action: TokenAction;
  owner: string;
  now?: number;
}

/**
 * 记录一次消费 token 的动作（best-effort：失败吞掉，不影响主流程）。
 * 种子项目（owner='seed'）不计入。
 */
export async function recordTokenAction(store: Store, opts: RecordTokenActionOpts): Promise<void> {
  try {
    const owner = (opts.owner || '').trim();
    if (!owner || owner === 'seed') return;
    const now = opts.now ?? Date.now();
    await store.insertAnalyticsEvent({
      name: opts.action,
      owner,
      day: analyticsDayKey(now, analyticsTzOffsetMinutes()),
      now,
    });
  } catch {
    /* 埋点失败不影响主流程 */
  }
}

export interface AnalyticsReportOpts {
  days?: number;
  now?: number;
}

/** 管理端报告：只返回 5 类消费 token 动作的 PV / UV（今日 / 区间 / 累计 + 去重合计） */
export async function getAnalyticsReport(store: Store, opts: AnalyticsReportOpts = {}): Promise<AnalyticsReport> {
  const now = opts.now ?? Date.now();
  const days = analyticsRangeDays(opts.days ?? 7);
  const tzOffsetMinutes = analyticsTzOffsetMinutes();
  const today = analyticsDayKey(now, tzOffsetMinutes);
  const sinceDay = analyticsSinceDay(days, now, tzOffsetMinutes);
  const { rows, overall } = await store.getActionAnalytics({ today, sinceDay, actions: TOKEN_ACTIONS });
  return buildActionReport({ days, now, tzOffsetMinutes, rows, overall });
}
