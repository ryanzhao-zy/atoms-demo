import { jsonError } from '../errors.ts';

/**
 * 调试工具台 API 的门禁：与 /api/admin/runs 一致，对照 ADMIN_TOKEN
 * （支持 x-admin-token 请求头，或 ?token= 查询参数方便 curl）。
 */
export function requireAdminToken(request: Request): Response | null {
  const expected = (process.env.ADMIN_TOKEN || '').trim();
  if (!expected) {
    return jsonError('INTERNAL', 'ADMIN_TOKEN 未配置（请在 .env.local 中设置后重启）', { status: 503 });
  }
  let token = '';
  try {
    token = request.headers.get('x-admin-token') || '';
  } catch {
    token = '';
  }
  if (!token) {
    try {
      token = new URL(request.url).searchParams.get('token') || '';
    } catch {
      token = '';
    }
  }
  if (token !== expected) return jsonError('UNAUTHENTICATED', '需要管理员 Token');
  return null;
}
