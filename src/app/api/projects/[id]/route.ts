import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getOwner } from '@/lib/owner';
import { jsonError } from '@/lib/errors';
import { reapStale } from '@/lib/reaper';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, ctx: Ctx) {
  const traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  const store = getStore();
  await reapStale(store).catch(() => {});
  const project = await store.getProject(id);
  if (!project) return jsonError('NOT_FOUND', '项目不存在', { traceId });
  const [messages, versions, plans] = await Promise.all([store.listMessages(id), store.listVersions(id), store.listPlans(id)]);
  return Response.json({ project, messages, versions, plans });
}

export async function DELETE(request: NextRequest, ctx: Ctx) {
  const traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) return jsonError('NOT_FOUND', '项目不存在', { traceId });
  const owner = getOwner(request);
  if (!project.isSeed && project.owner !== owner) {
    return jsonError('NOT_FOUND', '项目不存在', { traceId });
  }
  await store.deleteProject(id);
  return Response.json({ ok: true });
}
