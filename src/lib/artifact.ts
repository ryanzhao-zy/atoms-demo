/** 多文件产物协议：解析 / 序列化 / 探测辅助（路线 2 的产物契约入口） */

export interface ProjectFiles {
  files: Record<string, string>;
}

export const PROJECT_FENCE_LANG = 'project';
/** 每个文件以 `<file:相对路径>` 单独成行作为分隔头 */
const FILE_HEADER_RE = /^[ \t]*<file:([^>\s]+)>[ \t]*$/;
/** 模型有时会额外写收尾标记（`</file>` / `</file:src/App.tsx>`）：不是源码内容，解析时丢弃，否则会混进文件体导致构建语法错误 */
const FILE_CLOSER_RE = /^[ \t]*<\/file\b[^>]*>[ \t]*$/;

/**
 * 从 LLM 原始输出中提取 ```project 围栏，并解析为多文件映射。
 * 解析失败或无 <file:> 头时返回全量文本作为 index.html（向后兼容单文件形态）。
 */
export function parseProjectText(raw: string): Record<string, string> | null {
  const fence = new RegExp(`\`\`\`${PROJECT_FENCE_LANG}\\r?\\n([\\s\\S]*?)\\r?\\n\`\`\``, 'i').exec(raw);
  const body = fence ? fence[1] : null;
  if (body === null) return null;

  const lines = body.split(/\r?\n/);
  const files: Record<string, string> = {};
  let current: string | null = null;
  const buffer: string[] = [];

  const flush = () => {
    if (current && buffer.length > 0) files[current] = buffer.join('\n').replace(/\s+$/, '');
    buffer.length = 0;
  };

  for (const line of lines) {
    const header = FILE_HEADER_RE.exec(line);
    if (header) {
      flush();
      current = header[1].trim();
    } else if (FILE_CLOSER_RE.test(line)) {
      // 收尾标记不属于源码：丢弃，避免被当作文件体喂给 esbuild
      continue;
    } else if (current !== null) {
      buffer.push(line);
    }
  }
  flush();

  if (Object.keys(files).length === 0) {
    const all = body.replace(/\s+$/, '');
    if (all.trim()) files['index.html'] = all;
  }
  return Object.keys(files).length > 0 ? files : null;
}

/** 是否为多文件产物（含 index.html 之外的源文件） */
export function isProjectFiles(files: Record<string, string>): boolean {
  return Boolean(files && Object.keys(files).length > 0);
}

/** 序列化为 ```project 围栏文本（供模型输出参考 / 编辑回灌 / 日志展示） */
export function formatProjectText(files: Record<string, string>): string {
  const parts = Object.keys(files).map((name) => ` <file:${name}>\n${files[name]}`);
  return '```project\n' + parts.join('\n') + '\n```';
}

const EXT_ORDER = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', ''];
const INDEX_NAMES = ['index', 'index.tsx', 'index.ts', 'index.jsx', 'index.js', 'main'];

/** 在产物文件集中解析模块路径（支持省略扩展名 / index） */
export function resolveProjectFile(baseDir: string, spec: string, files: Record<string, string>): string | null {
  const clean = spec.replace(/^\.?\/+/, '');
  const candidate = (name: string) => (baseDir && baseDir !== '.' ? `${baseDir}/${name}` : name);

  for (const ext of EXT_ORDER) {
    const name = candidate(`${clean}${ext}`);
    if (name in files) return name;
  }
  for (const idx of INDEX_NAMES) {
    const name = candidate(`${clean}/${idx}`);
    if (name in files) return name;
  }
  for (const ext of EXT_ORDER) {
    const name = candidate(`${clean}/index${ext}`);
    if (name in files) return name;
  }
  for (const idx of INDEX_NAMES) {
    const name = candidate(`${clean}/${idx}`);
    if (name in files) return name;
  }
  return null;
}

/** 提取 index.html 里 `<script src>` 指向的入口模块路径 */
export function entryScriptFromHtml(html: string): string | null {
  const m = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>\s*<\/script>/i.exec(html);
  if (!m) return null;
  if (/^https?:/i.test(m[1])) return null; // 外部脚本，构建阶段拒绝
  return m[1].replace(/^\.?\/+/, '');
}
