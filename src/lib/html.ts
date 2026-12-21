const VIEWPORT_META = '<meta name="viewport" content="width=device-width, initial-scale=1">';
const CHARSET_META = '<meta charset="utf-8">';

/**
 * 从模型输出中提取 HTML 文档。
 * 兼容三种常见形态：```html 围栏、裸 <!doctype>/<html>、只有片段（含 <body>）。
 */
export function extractHtml(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;

  const fences = [...text.matchAll(/```(?:html|htm)?[ \t]*\r?\n?([\s\S]*?)```/gi)];
  let best: string | null = null;
  for (const m of fences) {
    const candidate = (m[1] ?? '').trim();
    if (candidate.length < 40) continue;
    if (/<!doctype/i.test(candidate) || /<html[\s>]/i.test(candidate)) return candidate;
    if (!best || candidate.length > best.length) best = candidate;
  }
  if (best && /<[a-z][\s\S]*>/i.test(best)) return best;

  const startMatch = /<!doctype html|<html[\s>]/i.exec(text);
  if (startMatch && startMatch.index !== undefined) {
    const from = text.slice(startMatch.index);
    const endMatch = /<\/html>/i.exec(from);
    return (endMatch ? from.slice(0, endMatch.index + 7) : from).trim();
  }
  if (/<body[\s>]/i.test(text)) return text;
  return null;
}

/** 补齐 doctype / html / head / charset / viewport，保证在 iframe 中稳定渲染 */
export function normalizeDocument(input: string): string {
  let html = input.trim();

  if (!/<html[\s>]/i.test(html)) {
    html = `<!doctype html>\n<html lang="zh-CN">\n<head>\n${CHARSET_META}\n${VIEWPORT_META}\n</head>\n<body>\n${html}\n</body>\n</html>`;
    return html;
  }

  if (!/^<!doctype/i.test(html)) {
    html = '<!doctype html>\n' + html;
  }

  if (!/<head[\s>]/i.test(html)) {
    html = html.replace(/<html[^>]*>/i, (open) => `${open}\n<head>\n${CHARSET_META}\n${VIEWPORT_META}\n</head>`);
  }
  if (!/charset\s*=/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (open) => `${open}\n${CHARSET_META}`);
  }
  if (!/name=["']?viewport["']?/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (open) => `${open}\n${VIEWPORT_META}`);
  }
  return html;
}

/** 归一化后的产物是否像一个真正可运行的应用 */
export function isUsableApp(html: string): boolean {
  return html.length >= 150 && /<body[\s>]/i.test(html) && /<\/html>/i.test(html);
}

/** 把 bridge 脚本注入到 <head> 之后（最早执行，能捕获后续所有运行时错误） */
export function injectBridge(html: string, script: string): string {
  const tag = `<script data-atoms-bridge="1">${script}</script>`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (open) => `${open}\n${tag}`);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html[^>]*>/i, (open) => `${open}\n<head>${tag}</head>`);
  }
  return tag + html;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
