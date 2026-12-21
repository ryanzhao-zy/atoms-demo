import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  let body: { versionId?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: '请求格式错误' }, { status: 400 });
  }
  const versionId = typeof body.versionId === 'string' ? body.versionId : '';
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) return Response.json({ error: '项目不存在' }, { status: 404 });
  if (project.status === 'generating') return Response.json({ error: '应用正在生成中，请稍候' }, { status: 409 });
  const version = await store.getVersionMeta(versionId);
  if (!version || version.projectId !== id) return Response.json({ error: '版本不存在' }, { status: 404 });

  await store.updateProject(id, { currentVersionId: version.id });
  return Response.json({ ok: true, currentVersionId: version.id });
}
