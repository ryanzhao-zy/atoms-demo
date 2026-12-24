/**
 * 工程包组装（下载用，纯函数、无 Node / DOM 依赖）：
 * 把版本的多文件源码 + 可独立运行的骨架（package.json / vite 配置 / tsconfig / README）合成一个目录，
 * 交给 zip 打包下载。骨架只在导出时补，**不写回 versions.files_json**，
 * 以保证 `/api/versions/:id/files` 契约仍是「模型产出的源码」。
 */

import { safeFileName } from './zip.ts';

export interface ProjectPackageInput {
  /** 模型产出的工程源码（路径 → 内容） */
  files: Record<string, string>;
  /** 交付的单页 HTML，作为 preview.html 一并放进包里（可空） */
  html?: string | null;
  title: string;
  version: number;
}

const REACT_DEPS = { react: '^19.0.0', 'react-dom': '^19.0.0' };
const REACT_DEV_DEPS = {
  '@types/react': '^19.0.0',
  '@types/react-dom': '^19.0.0',
  '@vitejs/plugin-react': '^4.3.4',
  typescript: '^5.7.2',
  vite: '^6.0.5',
};

/** 是否 React 工程（含 tsx / jsx 源文件） */
export function isReactProject(files: Record<string, string>): boolean {
  return Object.keys(files).some((n) => /\.(tsx|jsx)$/i.test(n));
}

/** 是否纯前端多文件工程（有 index.html 之外的源文件） */
export function isMultiFileProject(files: Record<string, string>): boolean {
  const keys = Object.keys(files);
  return keys.length > 1 || (keys.length === 1 && keys[0] !== 'index.html');
}

/**
 * Vite 要求入口 script 带 `type="module"`，否则 `/src/main.tsx` 会按经典脚本加载而报错。
 * 平台内联构建不需要它，所以只在导出时补齐。
 */
export function ensureModuleEntry(html: string): string {
  return html.replace(/<script(?![^>]*\btype=)([^>]*\bsrc=["'][^"']+["'][^>]*)>/i, '<script type="module"$1>');
}

function packageJson(react: boolean, title: string, version: number): string {
  const pkg = {
    name: 'nucleus-app',
    private: true,
    version: `1.0.${version}`,
    description: `${title}（Nucleus 导出的 v${version} 工程包）`,
    type: 'module',
    scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
    ...(react ? { dependencies: REACT_DEPS } : {}),
    devDependencies: react ? REACT_DEV_DEPS : { typescript: '^5.7.2', vite: '^6.0.5' },
  };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

function viteConfig(react: boolean): string {
  return react
    ? `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
});
`
    : `import { defineConfig } from 'vite';

export default defineConfig({});
`;
}

const TSCONFIG = `{
  "compilerOptions": {
    "target": "ES2020",
    "lib": ["ES2020", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "skipLibCheck": true,
    "isolatedModules": true,
    "noEmit": true,
    "types": ["vite/client"]
  },
  "include": ["src"]
}
`;

function readme(title: string, summary: string, react: boolean, version: number): string {
  return `# ${title}

Nucleus 导出的 **v${version}** 工程包${summary ? `：${summary}` : ''}。

## 直接预览

双击 \`preview.html\`（或拖进浏览器）即可看到平台内联打包后的交付页面，无需安装依赖。

## 作为工程运行

${react ? '本包是 Vite + React（TSX）工程。' : '本包是 Vite 原生 JS 工程。'}

\`\`\`bash
npm install
npm run dev      # 本地开发（默认 http://localhost:5173）
npm run build    # 产物输出到 dist/
\`\`\`

## 约定

- 数据用浏览器 \`localStorage\` 持久化，读写包在 try/catch 中；清站点数据即恢复初始状态。
- 不引用任何外部 CDN / 网络资源，图标为内联 SVG 或 emoji。
- 这是演示原型：无后端、无登录、无多租户隔离，用于生产前请自行审查与加固。
`;
}

/** 组装导出目录：源码（入口补 type="module"）+ 骨架 + preview.html */
export function buildProjectPackage(input: ProjectPackageInput): Record<string, string> {
  const react = isReactProject(input.files);
  const entries: Record<string, string> = {};
  for (const [name, content] of Object.entries(input.files)) {
    entries[name] = name.toLowerCase().endsWith('.html') ? ensureModuleEntry(content) : content;
  }
  const title = input.title?.trim() || 'Nucleus 应用';
  entries['package.json'] = packageJson(react, title, input.version);
  entries['vite.config.ts'] = viteConfig(react);
  if (react || Object.keys(input.files).some((n) => /\.(ts|tsx)$/i.test(n))) entries['tsconfig.json'] = TSCONFIG;
  entries['README.md'] = readme(title, '', react, input.version);
  entries['.gitignore'] = 'node_modules\ndist\n.DS_Store\n';
  if (input.html) entries['preview.html'] = input.html;
  return entries;
}

/** 下载用的 zip 文件名 */
export function projectZipName(title: string, version: number): string {
  return `${safeFileName(title, 'nucleus-app')}-v${version}.zip`;
}
