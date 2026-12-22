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

export type IdempotencyResult = { kind: 'proceed' } | { kind: 'replay'; response: Response } | { kind: 'conflict' };

function classify(existing: IdempotencyRecord | null, requestHash: string): IdempotencyResult {
  if (!existing) return { kind: 'proceed' };
  if (existing.requestHash !== requestHash) return { kind: 'conflict' };
  return { kind: 'replay', response: replayResponse(existing) };
}

/**
 * 只读检查（准入前）：已有记录 → 同 hash 重放 / 不同 hash 冲突；不写库、不产生副作用。
 * 重放 / 冲突应在限流、配额、状态校验之前短路，避免重复请求被再次计费或误报 409。
 */
export async function lookupIdempotent(
  store: Store,
  input: { owner: string; key: string; requestHash: string },
): Promise<IdempotencyResult> {
  return classify(await store.getIdempotency(input.owner, input.key), input.requestHash);
}

/**
 * 原子占位（准入通过后、写资源前）：插入成功 → proceed；并发已存在 → 重放 / 冲突。
 * 注意：占位之后若资源创建失败，必须调用 releaseIdempotent 回滚记录。
 */
export async function reserveIdempotent(
  store: Store,
  input: {
    owner: string;
    key: string;
    endpoint: string;
    requestHash: string;
    resourceId: string;
    responseBody: string;
    now?: number;
  },
): Promise<IdempotencyResult> {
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
  return classify(await store.getIdempotency(input.owner, input.key), input.requestHash);
}

/** 占位后失败回滚：删除记录，避免失败请求留下可重放的 200 响应（best-effort） */
export async function releaseIdempotent(store: Store, owner: string, key: string): Promise<void> {
  await store.deleteIdempotency(owner, key).catch(() => {});
}
