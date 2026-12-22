import { NextRequest } from 'next/server';
import { getReadStore, getStore } from '@/lib/store';
import { jsonError } from '@/lib/errors';
import { reapStale } from '@/lib/reaper';
import { verifyAdminRequest } from '@/lib/admin';
import { getAnalyticsReport } from '@/lib/analytics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 线上运维台 · Token 消耗动作 PV / UV（x-admin-token 或 ?token=）：
 *   GET /api/admin/analytics?days=7
 *   - 只统计 5 类会消费 token 的动作：planning / build / replan / edit / heal
 *   - PV = 动作触发次数；UV = 去重 owner（匿名 cookie）；自然日按 ANALYTICS_TZ_OFFSET_MINUTES（默认 UTC+8）
 *   - 报表读走只读副本（未配置即主库）；副本异常回退主库
 */
export async function GET(request: NextRequest) {
  const traceId = crypto.randomUUID();
  const auth = verifyAdminRequest(request);
  if (!auth.ok) {
    if (auth.reason === 'unconfigured') return jsonError('INTERNAL', 'ADMIN_TOKEN 未配置', { traceId, status: 503 });
    return jsonError('UNAUTHENTICATED', '需要管理员 Token', { traceId });
  }

  const store = getStore();
  await reapStale(store).catch(() => {});
  const rawDays = request.nextUrl.searchParams.get('days');
  const parsedDays = rawDays ? Number(rawDays) : NaN;
  const days = Number.isFinite(parsedDays) ? Math.min(90, Math.max(1, Math.floor(parsedDays))) : 7;

  const read = getReadStore();
  const report =
    read === store
      ? await getAnalyticsReport(store, { days })
      : await getAnalyticsReport(read, { days }).catch(() => getAnalyticsReport(store, { days }));
  return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
}
