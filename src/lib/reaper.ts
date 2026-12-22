import type { Store } from './store/types.ts';
import { AGENT_POLICY } from './contracts/policy.ts';
import { refundRunCredits } from './billing/index.ts';
import { analyticsRetentionMs } from './analytics/index.ts';

export interface ReapResult {
  interrupted: number;
  expired: number;
}

/**
 * 过期回收（reaper）：
 *  - 非终态超过 staleRunTimeoutMs → CAS 置 error(INTERRUPTED)，返还配额一次；
 *  - awaiting_approval 的计划超过 expiresAt → 计划 expired，项目 CAS 置 error，返还配额一次。
 * 读时惰性调用（list / detail / ready），也可由定时任务触发。
 */
export async function reapStale(store: Store, now = Date.now()): Promise<ReapResult> {
  const interrupted = await store.reapStaleProjects(now - AGENT_POLICY.staleRunTimeoutMs, now);
  for (const p of interrupted) {
    await store.refundQuota(p.owner, now).catch(() => {});
    if (p.runId) await refundRunCredits(store, p.owner, p.runId, 'interrupted', now).catch(() => {});
  }
  const expired = await store.expirePendingPlans(now);
  for (const p of expired) {
    await store.refundQuota(p.owner, now).catch(() => {});
  }
  // 基础设施惰性清理：过期限流桶 + 超期 SSE 事件（默认保留 7 天，可用 SSE_EVENT_RETENTION_MS 调整）
  const eventRetention = (() => {
    const n = Number(process.env.SSE_EVENT_RETENTION_MS);
    return Number.isFinite(n) && n > 0 ? n : 7 * 24 * 3600 * 1000;
  })();
  await store.pruneRateLimits(now - 2 * 24 * 3600 * 1000).catch(() => {});
  await store.pruneRunEvents(now - eventRetention).catch(() => {});
  // 埋点事件惰性清理（默认保留 180 天，ANALYTICS_RETENTION_DAYS 可调）
  await store.pruneAnalyticsEvents(now - analyticsRetentionMs()).catch(() => {});
  return { interrupted: interrupted.length, expired: expired.length };
}
