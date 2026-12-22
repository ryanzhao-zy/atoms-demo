import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getClientIp, resolveOwner } from '@/lib/owner';
import { jsonError } from '@/lib/errors';
import { rechargeAccount } from '@/lib/billing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Phase 1 Mock 充值：
 *   POST /api/billing/recharge { code, packageId }
 *   - 校验 ADMIN_TOKEN 作为充值码（timingSafeEqual；不记录、不回显 code）
 *   - 每 IP 每小时限制充值尝试次数（RECHARGE_RATE_LIMIT_PER_HOUR，默认 20）
 *   - 成功后写 recharge 流水并增加钱包余额
 */
export async function POST(request: NextRequest) {
  const traceId = crypto.randomUUID();
  let body: { code?: unknown; packageId?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('INVALID_ARGUMENT', '请求格式错误', { traceId });
  }
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  const packageId = typeof body.packageId === 'string' ? body.packageId.trim() : '';
  if (!code) return jsonError('INVALID_ARGUMENT', '请输入充值码', { traceId });
  if (!packageId) return jsonError('INVALID_ARGUMENT', '请选择充值套餐', { traceId });

  const store = getStore();
  const now = Date.now();
  const hourStart = Math.floor(now / 3_600_000);
  const limitRaw = Number(process.env.RECHARGE_RATE_LIMIT_PER_HOUR);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : 20;
  const hit = await store.hitRateLimit(
    `rate:recharge:${getClientIp(request)}:${hourStart}`,
    (hourStart + 1) * 3_600_000,
    now,
  );
  if (hit.count > limit) {
    return jsonError('RATE_LIMITED', '充值尝试过于频繁，请稍后再试', {
      traceId,
      headers: { 'Retry-After': String(Math.max(1, Math.ceil((hit.resetAt - now) / 1000))) },
    });
  }

  const resolved = resolveOwner(request);
  const result = await rechargeAccount(store, resolved.owner, packageId, code, now);
  if (!result.ok) {
    if (result.reason === 'invalid_package') return jsonError('INVALID_ARGUMENT', '无效的充值套餐', { traceId });
    if (result.reason === 'invalid_code') return jsonError('UNAUTHENTICATED', '充值码无效', { traceId });
    if (result.reason === 'admin_token_missing') {
      return jsonError('INTERNAL', 'ADMIN_TOKEN 未配置，暂不可充值', { traceId, status: 503 });
    }
    return jsonError('INTERNAL', '充值入账失败，请稍后重试', { traceId });
  }
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  if (resolved.setCookie) headers['Set-Cookie'] = resolved.setCookie;
  return Response.json(
    {
      ok: true,
      balance: result.balance,
      credited: result.credited,
      package: result.package,
      entry: result.entry,
    },
    { headers },
  );
}
