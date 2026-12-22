import { timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';

export type AdminAuthResult = { ok: true } | { ok: false; reason: 'unconfigured' | 'unauthorized' };

/** 管理接口鉴权：x-admin-token 头或 ?token=，与 ADMIN_TOKEN 常量时间比较 */
export function verifyAdminRequest(request: NextRequest): AdminAuthResult {
  const expected = (process.env.ADMIN_TOKEN || '').trim();
  if (!expected) return { ok: false, reason: 'unconfigured' };
  const token = request.headers.get('x-admin-token') || request.nextUrl.searchParams.get('token') || '';
  if (!token) return { ok: false, reason: 'unauthorized' };
  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return { ok: false, reason: 'unauthorized' };
  try {
    return timingSafeEqual(a, b) ? { ok: true } : { ok: false, reason: 'unauthorized' };
  } catch {
    return { ok: false, reason: 'unauthorized' };
  }
}
