import { NextRequest } from 'next/server';
import { getReadStore, getStore } from '@/lib/store';
import { jsonError } from '@/lib/errors';
import { reapStale } from '@/lib/reaper';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

/** 线上运维台数据：runs 汇总 + 最近明细（x-admin-token 或 ?token=，对照 ADMIN_TOKEN） */
export async function GET(request: NextRequest) {
  const traceId = crypto.randomUUID();
  const expected = (process.env.ADMIN_TOKEN || '').trim();
  if (!expected) return jsonError('INTERNAL', 'ADMIN_TOKEN 未配置', { traceId, status: 503 });
  const token = request.headers.get('x-admin-token') || request.nextUrl.searchParams.get('token') || '';
  if (token !== expected) return jsonError('UNAUTHENTICATED', '需要管理员 Token', { traceId });

  const store = getStore();
  await reapStale(store).catch(() => {});
  const limit = Math.min(1000, Math.max(1, Number(request.nextUrl.searchParams.get('limit')) || 300));
  // 报表类读走只读副本（未配置 DATABASE_READ_URL 时即主库）；副本异常时回退主库，弱一致性可接受
  const runs = await getReadStore()
    .listRuns({ limit })
    .catch(() => store.listRuns({ limit }));

  const llmKinds = new Set(['triage', 'plan', 'build', 'edit', 'heal']);
  const llmRuns = runs.filter((r) => llmKinds.has(r.kind));
  const succeeded = runs.filter((r) => r.status === 'succeeded').length;
  const failed = runs.filter((r) => r.status === 'failed').length;
  const durations = llmRuns.map((r) => r.durationMs).sort((a, b) => a - b);
  const ttfts = llmRuns
    .map((r) => r.ttftMs)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const errorCounts = new Map<string, number>();
  for (const r of runs) if (r.errorCode) errorCounts.set(r.errorCode, (errorCounts.get(r.errorCode) ?? 0) + 1);
  const errorTop = [...errorCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([code, count]) => ({ code, count }));
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const summary = {
    total: runs.length,
    today: runs.filter((r) => r.createdAt >= todayStart.getTime()).length,
    succeeded,
    failed,
    successRate: succeeded + failed > 0 ? Number((succeeded / (succeeded + failed)).toFixed(3)) : 1,
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
    p99Ms: percentile(durations, 99),
    ttftP50Ms: percentile(ttfts, 50),
    totalCost: Number(runs.reduce((n, r) => n + r.costEst, 0).toFixed(4)),
    totalTokens: runs.reduce((n, r) => n + r.promptTokens + r.completionTokens, 0),
    healRuns: runs.filter((r) => r.kind === 'heal').length,
    errorTop,
  };
  return Response.json({ summary, runs });
}
