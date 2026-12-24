import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'esbuild';
import { entryScriptFromHtml, resolveProjectFile } from './artifact.ts';

/** 构建失败时抛出，message 用于回灌给模型修复 */
export class ProjectBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectBuildError';
  }
}

const NAMESPACE = 'nucleus-project';
/** 虚拟根：产物相对路径映射到 /<name>；importer 形如 /src/main.tsx */
const ROOT = '/';
/** 用项目根目录定位 node_modules，解析裸导入（react 等） */
const packageRoot = fileURLToPath(new URL('../../package.json', import.meta.url));
const requireFromProject = createRequire(packageRoot);

/** 目前构建层支持 React（含原生 JS/TS 直连）；Vue/Svelte 后续 loader 扩展 */
type TemplateKind = 'react' | 'vanilla' | 'unknown';

function detectTemplateKind(files: Record<string, string>): TemplateKind {
  const names = Object.keys(files).map((n) => n.toLowerCase());
  if (names.some((n) => /\.vue$/.test(n))) return 'vue' as unknown as TemplateKind;
  if (names.some((n) => /\.svelte$/.test(n))) return 'svelte' as unknown as TemplateKind;
  const hasJsx = names.some((n) => /\.(tsx|jsx)$/.test(n));
  return hasJsx ? 'react' : 'vanilla';
}

/**
 * 内存虚拟文件系统插件：产物文件不落盘，直接由 onLoad 注入。
 * - 相对导入（./App）在产物内部解析；
 * - 裸导入（react / react-dom/client 等）用 createRequire 指向本项目 node_modules；
 * - 入口点（/src/main.tsx）在默认命名空间解析，需显式重定向到虚拟命名空间。
 */
function virtualFsPlugin(files: Record<string, string>, entry: string): Plugin {
  return {
    name: 'nucleus-virtual-fs',
    setup(b) {
      b.onResolve({ filter: /.*/, namespace: NAMESPACE }, (args) => {
        if (args.path.startsWith('.') || args.path.startsWith('/')) {
          const importerRel = args.path.startsWith('/')
            ? '.'
            : args.importer.startsWith(ROOT)
              ? path.posix.dirname(args.importer.slice(1))
              : '.';
          const spec = args.path.replace(/^\/+/, '');
          const resolved = resolveProjectFile(importerRel, spec, files);
          if (!resolved) {
            return {
              errors: [{ text: `模块无法解析：\`${spec}\`（来自 ${args.importer}）不在产物源码中` }],
            };
          }
          return { path: `${ROOT}${resolved}`, namespace: NAMESPACE };
        }
        // 裸导入（react / react-dom/client/react-dom/server 等）：指向本项目 node_modules
        try {
          return { path: requireFromProject.resolve(args.path) };
        } catch {
          return {
            errors: [{ text: `依赖 ${args.path} 无法在项目 node_modules 中找到` }],
          };
        }
      });

      // 入口点在默认命名空间解析：命中产物内部路径时重定向到虚拟命名空间
      b.onResolve({ filter: /^\// }, (args) => {
        const rel = args.path.replace(/^\/+/, '');
        if (rel === entry || (files[rel] !== undefined && args.path.startsWith('/'))) {
          return { path: `${ROOT}${rel}`, namespace: NAMESPACE };
        }
        return undefined;
      });

      b.onLoad({ filter: /.*/, namespace: NAMESPACE }, (args) => {
        const rel = args.path.replace(/^\/+/, '');
        const content = files[rel];
        if (content === undefined) return { errors: [{ text: `产物缺文件：${rel}` }] };
        const ext = path.extname(rel).toLowerCase();
        const loader =
          ext === '.tsx' || ext === '.ts'
            ? 'tsx'
            : ext === '.jsx' || ext === '.js' || ext === '.mjs' || ext === '.cjs'
              ? 'jsx'
              : ext === '.json'
                ? 'json'
                : ext === '.css'
                  ? 'css'
                  : 'js';
        return { contents: content, loader };
      });
    },
  };
}

/**
 * 将多文件产物构建为单 HTML bundle。
 * - 入口：index.html（含 <script src="…"> 指向源入口，如 /src/main.tsx）
 * - 源入口经 esbuild 打包为单个内联 <script>，替换原 script 标签
 * - 组件内 import './x.css' 的样式会产出独立 CSS chunk，并内联为 <style>
 * - 目前支持 React（TSX/JSX）与原生 JS；Vue/Svelte 预留后续 loader 扩展
 */
export async function buildProjectArtifact(files: Record<string, string>): Promise<{ html: string; js: string }> {
  const indexHtml = files['index.html'];
  if (!indexHtml) throw new ProjectBuildError('缺少 index.html，多文件产物必须以 index.html 作为入口');
  const srcPath = entryScriptFromHtml(indexHtml);
  if (!srcPath) throw new ProjectBuildError('index.html 中未找到 <script src="…"> 入口脚本');
  const entry = resolveProjectFile('.', srcPath, files);
  if (!entry) throw new ProjectBuildError(`入口脚本 ${srcPath} 不存在于产物文件中`);
  const kind = detectTemplateKind(files);
  if (kind !== 'react' && kind !== 'vanilla') {
    throw new ProjectBuildError(`暂不支持 ${kind} 工程（当前构建层支持 React / 原生 JS）`);
  }

  let chunks: { js: string; css: string };
  try {
    // 只在真的要打包多文件产物时才加载 esbuild（它会 fork 原生子进程）。
    // 顶层静态 import 会让 dev 下每条引用校验链的路由都付出这个开销，低内存机器上容易触发
    // `uv_spawn` / Turbopack worker OOM（见 docs/10-低内存崩溃复现.md）。
    const { build } = await import('esbuild');
    const result = await build({
      entryPoints: [`${ROOT}${entry}`.replace('//', '/')],
      bundle: true,
      write: false,
      outfile: 'nucleus-bundle.js',
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      loader: { '.json': 'json' },
      define: { 'process.env.NODE_ENV': '"production"' },
      target: ['es2020'],
      plugins: [virtualFsPlugin(files, entry)],
      legalComments: 'none',
      minify: false,
      logLevel: 'silent',
    });
    const js = result.outputFiles.find((f) => f.path.endsWith('.js') && !f.path.endsWith('.css'))?.text ?? '';
    const css = result.outputFiles
      .filter((f) => f.path.endsWith('.css'))
      .map((f) => f.text)
      .join('\n');
    if (!js) throw new ProjectBuildError('esbuild 未产出 JS bundle');
    chunks = { js, css };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ProjectBuildError(`构建失败（${entry}）：${truncateBuildError(message)}`);
  }

  const escapedJs = chunks.js.replace(/<\/script/gi, '<\\/script');
  const styleTag = chunks.css ? `\n<style>\n${chunks.css}\n</style>` : '';
  // 替换值必须走函数形式：字符串替换会把产物里的 `$&` / `$1` / `$'` 当成引用展开
  // （react-dom 内含 `.replace(re, '$&/')`，字符串替换会把它换成被匹配的 <script src> 标签本身）
  let html = indexHtml.replace(
    /<script\b[^>]*\bsrc\s*=\s*["'][^"']+["'][^>]*>\s*<\/script>/i,
    () => `<script>${escapedJs}</script>`,
  );
  if (styleTag) {
    html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, () => `${styleTag}\n</head>`) : styleTag + '\n' + html;
  }
  return { html, js: escapedJs };
}

function truncateBuildError(message: string): string {
  const firstError = message
    .split(/\n/)
    .find((l) => l.trim() && !l.startsWith('>') && !l.trim().startsWith('╵') && /\.(tsx?|jsx?|css|json)/.test(l));
  const cleaned = (firstError ?? message)
    .replace(/.*\/src\//g, 'src/')
    .replace(/.*\/__nucleus__\//g, '')
    .trim();
  return cleaned.length > 320 ? cleaned.slice(0, 320) + '…' : cleaned;
}
