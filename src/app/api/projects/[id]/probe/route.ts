import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getOwner } from '@/lib/owner';
import { sseResponse, sseStream } from '@/lib/sse';
import { jsonError } from '@/lib/errors';
import { getDeps, runProbeResult } from '@/lib/agents/orchestrator';
import type { VerifyIssue } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

function sanitizeIssues(raw: unknown): VerifyIssue[] {
  if (!Array.isArray(raw)) return [];
  const out: VerifyIssue[] = [];
  for (const item of raw.slice(0, 20)) {
    if (typeof item === 'string') {
      out.push({ code: 'RUNTIME_ERROR', severity: 'blocker', message: item.slice(0, 500) });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const message = typeof r.message === 'string' ? r.message.slice(0, 500) : '';
    if (!message) continue;
    out.push({
      code: typeof r.code === 'string' ? r.code.slice(0, 40) : 'RUNTIME_ERROR',
      severity: r.severity === 'warning' ? 'warning' : 'blocker',
      message,
      detail: typeof r.detail === 'string' ? r.detail.slice(0, 1000) : undefined,
    });
  }
  return out;
}

/** 探测结果回报：ok → ready；runtime-error → Healer 自愈 → 新版本再探测（SSE） */
export async function POST(request: NextRequest, ctx: Ctx) {
  let traceId = crypto.randomUUID();
  const { id } = await ctx.params;
  let body: { versionId?: unknown; ok?: unknown; issues?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError('INVALID_ARGUMENT', '请求格式错误', { traceId });
  }
  const versionId = typeof body.versionId === 'string' ? body.versionId : '';
  if (!versionId || typeof body.ok !== 'boolean') {
    return jsonError('INVALID_ARGUMENT', '缺少 versionId 或 ok', { traceId });
  }
  const issues = sanitizeIssues(body.issues);

  const store = getStore();
  const project = await store.getProject(id);
  const owner = getOwner(request);
  const ownerOk = Boolean(owner && project && project.owner === owner);
  const seedOk = Boolean(project && project.isSeed && project.owner === 'seed');
  if (!project || (!ownerOk && !seedOk)) return jsonError('NOT_FOUND', '项目不存在', { traceId });
  // 探测回报归属到启动该轮构建 / 自愈的 traceId（= activeRunId）
  if (project.activeRunId) traceId = project.activeRunId;
  if (project.status !== 'verifying' || !project.activeRunId) {
    return jsonError('STATE_CONFLICT', `当前状态不接受探测结果（status=${project.status}）`, { traceId });
  }
  const versions = await store.listVersions(id);
  const candidate = versions[versions.length - 1];
  if (!candidate || candidate.id !== versionId) {
    return jsonError('STATE_CONFLICT', '探测的版本不是当前候选版本', { traceId });
  }

  const deps = getDeps();
  const runId = project.activeRunId;
  const ok = body.ok === true && !issues.some((i) => i.severity !== 'warning');
  const stream = sseStream(async (emit, signal) => {
    await runProbeResult(deps, { project, candidate, ok, issues, runId }, emit, signal);
  }, request.signal);
  return sseResponse(stream);
}
