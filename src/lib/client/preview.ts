/**
 * 预览沙箱的"第二 origin"：
 *  - iframe 使用 `sandbox="allow-scripts allow-same-origin ..."` 时，生成的应用可以正常使用原生 localStorage；
 *  - 只要 iframe 文档的 origin 与宿主页面不同源，它就访问不到宿主页面的 DOM / Cookie（浏览器同源策略隔离）。
 *  - 本地开发自动在 localhost <-> 127.0.0.1 之间互换；线上通过 NEXT_PUBLIC_PREVIEW_ORIGIN 指定第二个域名。
 */
export function getPreviewOrigin(): string {
  const envOrigin = (process.env.NEXT_PUBLIC_PREVIEW_ORIGIN || '').trim().replace(/\/+$/, '');
  if (envOrigin) return envOrigin;
  if (typeof window === 'undefined') return '';
  const { protocol, hostname, port } = window.location;
  const suffix = port ? `:${port}` : '';
  if (hostname === 'localhost') return `${protocol}//127.0.0.1${suffix}`;
  if (hostname === '127.0.0.1') return `${protocol}//localhost${suffix}`;
  return '';
}

export function versionRawUrl(
  versionId: string,
  opts?: { bridge?: boolean; cacheBust?: number; perf?: boolean },
): string {
  const origin = getPreviewOrigin();
  const bridge = opts?.bridge === false ? '0' : '1';
  const bust = opts?.cacheBust ? `&r=${opts.cacheBust}` : '';
  const perf = opts?.perf ? '&perf=1' : '';
  return `${origin}/api/versions/${versionId}/raw?bridge=${bridge}${bust}${perf}`;
}
