import type { Store } from './store/types.ts';
import { AGENT_POLICY } from './contracts/policy.ts';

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
  }
  const expired = await store.expirePendingPlans(now);
  for (const p of expired) {
    await store.refundQuota(p.owner, now).catch(() => {});
  }
  return { interrupted: interrupted.length, expired: expired.length };
}
