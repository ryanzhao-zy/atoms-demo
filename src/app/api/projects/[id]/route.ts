import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getOwner } from '@/lib/owner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) return Response.json({ error: '项目不存在' }, { status: 404 });
  const [messages, versions] = await Promise.all([store.listMessages(id), store.listVersions(id)]);
  return Response.json({ project, messages, versions });
}

export async function DELETE(request: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) return Response.json({ error: '项目不存在' }, { status: 404 });
  const owner = getOwner(request);
  if (!project.isSeed && project.owner !== owner) {
    return Response.json({ error: '无权删除该项目' }, { status: 403 });
  }
  await store.deleteProject(id);
  return Response.json({ ok: true });
}
