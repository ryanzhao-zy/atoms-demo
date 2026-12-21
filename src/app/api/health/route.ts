import { getStore, getStoreKind } from '@/lib/store';
import { getLlmMode } from '@/lib/llm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 部署健康检查：数据库连通性 + 当前存储类型 + LLM 模式 */
export async function GET() {
  const startedAt = Date.now();
  const db = getStoreKind();
  const llm = getLlmMode();
  try {
    await getStore().ping();
    return Response.json({
      ok: true,
      db,
      llm,
      latencyMs: Date.now() - startedAt,
      time: new Date().toISOString(),
    });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        db,
        llm,
        error: err instanceof Error ? err.message : 'unknown error',
        time: new Date().toISOString(),
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
