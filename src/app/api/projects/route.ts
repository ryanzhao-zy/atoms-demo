import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getClientIp, getOwner, resolveOwner } from '@/lib/owner';
import { checkRateLimit } from '@/lib/rate-limit';
import { makeSlug } from '@/lib/slug';
import { sseResponse, sseStream } from '@/lib/sse';
import { getProvider } from '@/lib/llm';
import { runInitialGeneration } from '@/lib/pipeline';
import type { ProjectDTO } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

export async function GET(request: NextRequest) {
  const store = getStore();
  const headers: Record<string, string> = {};
  let mine: ProjectDTO[] = [];
  const owner = getOwner(request);
  if (owner) {
    mine = await store.listProjectsByOwner(owner);
  } else {
    const resolved = resolveOwner(request);
    if (resolved.setCookie) headers['Set-Cookie'] = resolved.setCookie;
  }
  const seeds = await store.listSeedProjects();
  return Response.json({ mine, seeds }, { headers });
}

export async function POST(request: NextRequest) {
  let body: { prompt?: unknown; seed?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('请求格式错误', 400);
  }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (prompt.length < 2) return jsonError('请至少输入 2 个字的需求描述', 400);
  if (prompt.length > 2000) return jsonError('需求描述过长（最多 2000 字）', 400);

  const isSeed = body.seed === true && process.env.ALLOW_SEED === '1';
  let owner = 'seed';
  let setCookie: string | undefined;
  if (!isSeed) {
    const rl = checkRateLimit(getClientIp(request));
    if (!rl.ok) return jsonError(rl.message, 429);
    const resolved = resolveOwner(request);
    owner = resolved.owner;
    setCookie = resolved.setCookie;
  }

  const store = getStore();
  const id = crypto.randomUUID();
  const slug = makeSlug();
  const project = await store.createProject({
    id,
    slug,
    owner,
    title: '未命名应用',
    initialPrompt: prompt,
    status: 'generating',
    isSeed,
  });

  const { provider, model, plannerModel } = getProvider();
  const deps = { store, provider, model, plannerModel };

  const stream = sseStream(async (emit, signal) => {
    emit({ type: 'project', project: { id: project.id, slug: project.slug, title: project.title } });
    await runInitialGeneration(deps, project, prompt, emit, signal);
  }, request.signal);

  const headers: Record<string, string> = {};
  if (setCookie) headers['Set-Cookie'] = setCookie;
  return sseResponse(stream, headers);
}
