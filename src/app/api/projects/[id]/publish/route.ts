import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getOwner } from '@/lib/owner';
import { jsonError } from '@/lib/errors';
import type { PublishMode } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** 发布模式：latest（始终最新，/p/[slug] 跟随 current）| pinned（固定版本，需 versionId） */
export async function POST(request: NextRequest, ctx: Ctx) {
  const traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  let body: { mode?: unknown; versionId?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('INVALID_ARGUMENT', '请求格式错误', { traceId });
  }
  const mode = body.mode;
  if (mode !== 'latest' && mode !== 'pinned')
    return jsonError('INVALID_ARGUMENT', 'mode 必须为 latest | pinned', { traceId });

  const store = getStore();
  const project = await store.getProject(id);
  const owner = getOwner(request);
  if (!project || !owner || project.owner !== owner) return jsonError('NOT_FOUND', '项目不存在', { traceId });
  if (project.status !== 'ready' || !project.currentVersionId) {
    return jsonError('STATE_CONFLICT', `当前状态不可发布（status=${project.status}）`, { traceId });
  }

  if (mode === 'pinned') {
    const versionId = typeof body.versionId === 'string' ? body.versionId : '';
    const version = versionId ? await store.getVersionMeta(versionId) : null;
    if (!version || version.projectId !== id)
      return jsonError('INVALID_ARGUMENT', '固定版本需要有效的 versionId', { traceId });
    await store.updateProject(id, { publishMode: 'pinned' satisfies PublishMode, publishedVersionId: version.id });
    return Response.json({ ok: true, publishMode: 'pinned', publishedVersionId: version.id });
  }

  await store.updateProject(id, { publishMode: 'latest', publishedVersionId: null });
  return Response.json({ ok: true, publishMode: 'latest', publishedVersionId: null });
}
