import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** 返回版本的多文件工程源码（```project 围栏形态），package.json 等元数据不暴露。
 *  单文件 HTML 版本返回 { files: null }，由前端回退到 /raw 展示。 */
export async function GET(_request: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const version = await getStore().getVersion(id);
  if (!version) return new Response('Not found', { status: 404 });
  const files = version.files && Object.keys(version.files).length > 0 ? version.files : null;
  return Response.json({ files });
}
