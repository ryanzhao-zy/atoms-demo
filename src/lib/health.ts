import { getStore, getStoreKind } from './store/index.ts';
import { getLlmMode } from './llm/models.ts';

export async function healthReadyResponse(): Promise<Response> {
  const startedAt = Date.now();
  try {
    await getStore().ping();
    return Response.json({
      ok: true,
      db: getStoreKind(),
      llm: getLlmMode(),
      latencyMs: Date.now() - startedAt,
      time: new Date().toISOString(),
    });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        db: getStoreKind(),
        error: err instanceof Error ? err.message : 'unknown error',
        time: new Date().toISOString(),
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
