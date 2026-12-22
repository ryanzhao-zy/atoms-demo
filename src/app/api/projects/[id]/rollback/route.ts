import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getOwner } from '@/lib/owner';
import { jsonError } from '@/lib/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, ctx: Ctx) {
  const traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  let body: { versionId?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('INVALID_ARGUMENT', '请求格式错误', { traceId });
  }
  const versionId = typeof body.versionId === 'string' ? body.versionId : '';
  if (!versionId) return jsonError('INVALID_ARGUMENT', '缺少 versionId', { traceId });

  const store = getStore();
  const project = await store.getProject(id);
  const owner = getOwner(request);
  if (!project || !owner || project.owner !== owner) return jsonError('NOT_FOUND', '项目不存在', { traceId });
  if (project.status !== 'ready')
    return jsonError('STATE_CONFLICT', `当前状态不可回滚（status=${project.status}）`, { traceId });
  const version = await store.getVersionMeta(versionId);
  if (!version || version.projectId !== id) return jsonError('NOT_FOUND', '版本不存在', { traceId });

  await store.updateProject(id, { currentVersionId: version.id });
  return Response.json({ ok: true, currentVersionId: version.id });
}
