import type { NextRequest } from 'next/server';

export const OWNER_COOKIE = 'nucleus_owner';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ResolvedOwner {
  owner: string;
  /** 首次访问时下发的新 cookie；已有则 undefined */
  setCookie?: string;
}

/** 匿名身份：无需注册，用 httpOnly cookie 区分"我的项目" */
export function resolveOwner(req: NextRequest): ResolvedOwner {
  const existing = req.cookies.get(OWNER_COOKIE)?.value;
  if (existing && UUID_RE.test(existing)) return { owner: existing };
  const owner = crypto.randomUUID();
  const setCookie = `${OWNER_COOKIE}=${owner}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`;
  return { owner, setCookie };
}

export function getOwner(req: NextRequest): string | null {
  const existing = req.cookies.get(OWNER_COOKIE)?.value;
  return existing && UUID_RE.test(existing) ? existing : null;
}

export function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip') || 'local';
}
