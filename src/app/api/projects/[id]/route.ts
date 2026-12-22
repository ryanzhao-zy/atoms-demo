import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getOwner } from '@/lib/owner';
import { jsonError } from '@/lib/errors';
import { reapStale } from '@/lib/reaper';
import { summarizeProjectTraces } from '@/lib/traces';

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
  const [messages, versions, plans, runs] = await Promise.all([
    store.listMessages(id),
    store.listVersions(id),
    store.listPlans(id),
    store.listRuns({ projectId: id, limit: 500 }),
  ]);
  return Response.json({ project, messages, versions, plans, traces: summarizeProjectTraces(runs) });
}

/** 重命名：校验 owner 归属与名称长度；处理中的项目暂不允许改名（避免被计划标题回写覆盖） */
export async function PATCH(request: NextRequest, ctx: Ctx) {
  const traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  let body: { title?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('INVALID_ARGUMENT', '请求格式错误', { traceId });
  }
  if (typeof body.title !== 'string') {
    return jsonError('INVALID_ARGUMENT', '缺少项目名称', { traceId });
  }
  const title = body.title.replace(/\s+/g, ' ').trim();
  if (title.length < 1 || title.length > 60) {
    return jsonError('INVALID_ARGUMENT', '项目名称需为 1–60 个字符', { traceId });
  }

  const store = getStore();
  const project = await store.getProject(id);
  const owner = getOwner(request);
  if (!project || !owner || project.owner !== owner) {
    return jsonError('NOT_FOUND', '项目不存在', { traceId });
  }
  if (
    project.status === 'planning' ||
    project.status === 'building' ||
    project.status === 'verifying' ||
    project.status === 'healing'
  ) {
    return jsonError('STATE_CONFLICT', '项目正在处理中，请稍后再重命名', { traceId });
  }

  const updated = await store.casUpdateProject(id, {}, { title }, Date.now());
  if (!updated) return jsonError('NOT_FOUND', '项目不存在', { traceId });
  const fresh = await store.getProject(id);
  return Response.json({ ok: true, project: fresh ?? { ...project, title } });
}

export async function DELETE(request: NextRequest, ctx: Ctx) {
  const traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  const store = getStore();
  const project = await store.getProject(id);
  if (!project) return jsonError('NOT_FOUND', '项目不存在', { traceId });
  const owner = getOwner(request);
  // 写接口一律校验 owner 归属（含种子项目）；跨 owner / 缺 cookie 一律 404，掩盖存在性
  if (!owner || project.owner !== owner) {
    return jsonError('NOT_FOUND', '项目不存在', { traceId });
  }
  await store.deleteProject(id);
  return Response.json({ ok: true });
}
