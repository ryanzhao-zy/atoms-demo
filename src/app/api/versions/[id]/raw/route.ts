import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { BRIDGE_SCRIPT } from '@/lib/bridge';
import { injectBridge } from '@/lib/html';
import { injectPerfProbe } from '@/lib/perf/preview-probe';
import { etagFor, getVersionRawCache } from '@/lib/cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** 直接返回某个版本的 HTML（供 iframe 预览 / 查看源码 / 下载）。
 *  bridge=1（默认）注入桥接脚本；bridge=0 返回干净源码。
 *  perf=1 额外注入前端性能探针（仅 Web 性能调试可用时由可见预览 iframe 携带）。
 *  版本 HTML 不可变：走进程内 TTL/LRU 缓存 + ETag/304（可重建读视图，权威状态不缓存）。 */
export async function GET(request: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const withBridge = request.nextUrl.searchParams.get('bridge') !== '0';
  const withPerf = request.nextUrl.searchParams.get('perf') === '1';
  const cacheKey = `${id}:${withBridge ? 'b1' : 'b0'}:${withPerf ? 'p1' : 'p0'}`;
  const cache = getVersionRawCache();
  let html = cache.get(cacheKey);
  if (html === undefined) {
    const version = await getStore().getVersion(id);
    if (!version) {
      return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    html = withBridge ? injectBridge(version.html, BRIDGE_SCRIPT) : version.html;
    if (withPerf) html = injectPerfProbe(html);
    cache.set(cacheKey, html);
  }
  const etag = etagFor(html);
  const cacheHeaders = {
    ETag: etag,
    'Cache-Control': 'private, max-age=60, stale-while-revalidate=300',
    'X-Content-Type-Options': 'nosniff',
  };
  const ifNoneMatch = request.headers.get('if-none-match');
  if (ifNoneMatch && ifNoneMatch.split(',').some((t) => t.trim() === etag || t.trim() === `W/${etag}`)) {
    return new Response(null, { status: 304, headers: cacheHeaders });
  }
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      ...cacheHeaders,
    },
  });
}
