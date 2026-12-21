import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getClientIp } from '@/lib/owner';
import { checkRateLimit } from '@/lib/rate-limit';
import { sseResponse, sseStream } from '@/lib/sse';
import { getProvider } from '@/lib/llm';
import { runEdit } from '@/lib/pipeline';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  let body: { content?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: '请求格式错误' }, { status: 400 });
  }
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (content.length < 2) return Response.json({ error: '请描述你想要的修改（至少 2 个字）' }, { status: 400 });
  if (content.length > 1000) return Response.json({ error: '修改描述过长（最多 1000 字）' }, { status: 400 });

  const store = getStore();
  const project = await store.getProject(id);
  if (!project) return Response.json({ error: '项目不存在' }, { status: 404 });
  if (project.status === 'generating') return Response.json({ error: '应用正在生成中，请稍候' }, { status: 409 });
  if (!project.currentVersionId) return Response.json({ error: '项目还没有可修改的版本' }, { status: 409 });

  const rl = checkRateLimit(getClientIp(request));
  if (!rl.ok) return Response.json({ error: rl.message }, { status: 429 });

  await store.updateProject(id, { status: 'generating' });
  const { provider, model, plannerModel } = getProvider();
  const deps = { store, provider, model, plannerModel };

  const stream = sseStream(async (emit, signal) => {
    await runEdit(deps, project, content, emit, signal);
  }, request.signal);

  return sseResponse(stream);
}
