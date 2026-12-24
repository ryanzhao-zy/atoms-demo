import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { getOwner } from '@/lib/owner';
import { jsonError } from '@/lib/errors';
import { sandboxStrict } from '@/lib/sandbox';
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

  // SANDBOX_STRICT=1：发布前必须有一次「服务端沙箱权威验收通过」的记录（mock / 未验收不放行）
  if (sandboxStrict()) {
    const targetId =
      mode === 'pinned' && typeof body.versionId === 'string' && body.versionId
        ? body.versionId
        : project.currentVersionId;
    const target = targetId ? await store.getVersionMeta(targetId) : null;
    const verification = target?.verification;
    if (!verification || !verification.authoritative) {
      return jsonError(
        'VERIFY_REQUIRED',
        '该版本没有后端沙箱的权威验收记录（当前为未验收或静态推断）；请启用 SANDBOX_DRIVER=playwright 后重试构建，或关闭 SANDBOX_STRICT',
        { traceId },
      );
    }
    if (!verification.ok) {
      return jsonError('VERIFY_REQUIRED', `后端沙箱验收未通过：${verification.issues[0]?.message ?? '存在缺陷'}`, {
        traceId,
      });
    }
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
