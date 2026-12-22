import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { jsonError } from '@/lib/errors';
import { requireAdminToken } from '@/lib/debug/http';
import { buildDebugTrace } from '@/lib/debug/trace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ runId: string }> };

/**
 * Trace 调试：按 traceId（= runId，一次用户动作）返回该链路的全部 runs 行（span）、
 * 聚合摘要、关联版本，以及按记录引用重建的上下文输入（供带入调试台试跑）。
 */
export async function GET(request: NextRequest, ctx: Ctx) {
  const denied = requireAdminToken(request);
  if (denied) return denied;

  const { runId: raw } = await ctx.params;
  let runId = '';
  try {
    runId = decodeURIComponent(raw || '').trim();
  } catch {
    runId = (raw || '').trim();
  }
  if (!runId || runId.length > 80) {
    return jsonError('INVALID_ARGUMENT', '缺少合法的 traceId（runId）');
  }

  const store = getStore();
  const runs = await store.listRuns({ runId, limit: 200 });
  if (runs.length === 0) {
    return jsonError('NOT_FOUND', '未找到该 traceId 对应的运行记录（traceId = runId）');
  }
  const projectId = runs[0]!.projectId;
  const [project, versions, messages, plans] = await Promise.all([
    store.getProject(projectId),
    store.listVersions(projectId),
    store.listMessages(projectId),
    store.listPlans(projectId),
  ]);
  const fullVersions = await Promise.all(versions.map((v) => store.getVersion(v.id).catch(() => null)));
  const versionHtml: Record<string, string> = {};
  for (const v of fullVersions) {
    if (v) versionHtml[v.id] = v.html;
  }
  const body = buildDebugTrace({
    runId,
    project: project ?? null,
    runs,
    versions,
    messages,
    plans,
    versionHtml,
  });
  if (!body.found) {
    return jsonError('NOT_FOUND', '未找到该 traceId 对应的运行记录（traceId = runId）');
  }
  return Response.json(body);
}
