import { createHash } from 'node:crypto';
import type { IdempotencyRecord } from './store/types.ts';
import type { Store } from './store/types.ts';

export function hashRequest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function idempotencyKeyFrom(request: Request): string | null {
  const k = request.headers.get('idempotency-key')?.trim();
  if (!k || k.length > 128) return null;
  return k;
}

export function replayResponse(record: IdempotencyRecord): Response {
  return new Response(record.responseBody, {
    status: record.responseStatus,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Idempotent-Replayed': '1',
      'Cache-Control': 'no-store',
    },
  });
}

export type BeginResult =
  | { kind: 'proceed' }
  | { kind: 'replay'; response: Response }
  | { kind: 'conflict' };

/** 幂等准入：已存在 → 同 hash 重放 / 不同 hash 冲突；不存在 → 原子占位（resourceId 预先生成） */
export async function beginIdempotent(
  store: Store,
  input: { owner: string; key: string; endpoint: string; requestHash: string; resourceId: string; responseBody: string; now?: number },
): Promise<BeginResult> {
  const existing = await store.getIdempotency(input.owner, input.key);
  if (existing) {
    if (existing.requestHash !== input.requestHash) return { kind: 'conflict' };
    return { kind: 'replay', response: replayResponse(existing) };
  }
  const inserted = await store.insertIdempotency({
    owner: input.owner,
    key: input.key,
    endpoint: input.endpoint,
    requestHash: input.requestHash,
    resourceId: input.resourceId,
    responseStatus: 200,
    responseBody: input.responseBody,
    createdAt: input.now ?? Date.now(),
  });
  if (inserted) return { kind: 'proceed' };
  const again = await store.getIdempotency(input.owner, input.key);
  if (!again) return { kind: 'proceed' };
  if (again.requestHash !== input.requestHash) return { kind: 'conflict' };
  return { kind: 'replay', response: replayResponse(again) };
}
