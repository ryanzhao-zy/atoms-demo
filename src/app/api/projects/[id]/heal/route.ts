import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getClientIp } from '@/lib/owner';
import { checkRateLimit } from '@/lib/rate-limit';
import { sseResponse, sseStream } from '@/lib/sse';
import { getProvider } from '@/lib/llm';
import { runHeal } from '@/lib/pipeline';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  let body: { message?: unknown; stack?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: '请求格式错误' }, { status: 400 });
  }
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1000) : '';
  const stack = typeof body.stack === 'string' ? body.stack.slice(0, 3000) : undefined;
  if (!message) return Response.json({ error: '缺少错误信息' }, { status: 400 });

  const store = getStore();
  const project = await store.getProject(id);
  if (!project) return Response.json({ error: '项目不存在' }, { status: 404 });
  if (project.status === 'generating') return Response.json({ error: '应用正在生成中，请稍候' }, { status: 409 });
  if (!project.currentVersionId) return Response.json({ error: '项目还没有可修复的版本' }, { status: 409 });

  const rl = checkRateLimit(getClientIp(request));
  if (!rl.ok) return Response.json({ error: rl.message }, { status: 429 });

  await store.updateProject(id, { status: 'generating' });
  const { provider, model, plannerModel } = getProvider();
  const deps = { store, provider, model, plannerModel };

  const stream = sseStream(async (emit, signal) => {
    await runHeal(deps, project, { message, stack }, emit, signal);
  }, request.signal);

  return sseResponse(stream);
}
