import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { BRIDGE_SCRIPT } from '@/lib/bridge';
import { injectBridge } from '@/lib/html';
import { injectPerfProbe } from '@/lib/perf/preview-probe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** 直接返回某个版本的 HTML（供 iframe 预览 / 查看源码 / 下载）。
 *  bridge=1（默认）注入桥接脚本；bridge=0 返回干净源码。
 *  perf=1 额外注入前端性能探针（仅 Web 性能调试可用时由可见预览 iframe 携带）。 */
export async function GET(request: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const version = await getStore().getVersion(id);
  if (!version) {
    return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const withBridge = request.nextUrl.searchParams.get('bridge') !== '0';
  const withPerf = request.nextUrl.searchParams.get('perf') === '1';
  let html = withBridge ? injectBridge(version.html, BRIDGE_SCRIPT) : version.html;
  if (withPerf) html = injectPerfProbe(html);
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
