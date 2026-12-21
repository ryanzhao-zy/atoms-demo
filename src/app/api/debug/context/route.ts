import { NextRequest } from 'next/server';
import { jsonError } from '@/lib/errors';
import { requireAdminToken } from '@/lib/debug/http';
import { assembleDebugContext } from '@/lib/debug/assemble';
import { parseDebugInput } from '@/lib/debug/parse';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 调试工具台：按角色装配上下文（system / user），不调用模型 */
export async function POST(request: NextRequest) {
  const denied = requireAdminToken(request);
  if (denied) return denied;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonError('INVALID_ARGUMENT', '请求体不是合法 JSON');
  }
  const parsed = parseDebugInput(raw);
  if (!parsed.ok) return jsonError('INVALID_ARGUMENT', parsed.message);

  return Response.json({ context: assembleDebugContext(parsed.input) });
}
