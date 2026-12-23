// 内置 React 工程模板（路线 2）：默认生成 multi-file React 结构，构建层打包为单 HTML。
import type { Plan } from '../types.ts';

/**
 * 基于用户需求生成多文件 React 工程（index.html / src/main.tsx / src/App.tsx / src/index.css）。
 * 生成规则：App 使用 React 函数组件 + useState/useEffect，样式抽到 src/index.css，
 * 入口 index.html 仅挂载 #root 并引用 src/main.tsx。
 */
export function createReactProjectFiles(plan: Plan, prompt: string): Record<string, string> {
  const features =
    plan.features && plan.features.length > 0
      ? plan.features.map((f) => `  - ${f}`).join('\n')
      : '  - 按需求实现核心功能';
  const title = plan.title || '我的应用';
  const summary = plan.summary || prompt;

  return {
    'index.html': `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
</head>
<body>
  <div id="root"></div>
  <script src="/src/main.tsx"></script>
</body>
</html>`,
    'src/main.tsx': `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}`,
    'src/App.tsx': `import { useEffect, useState } from 'react';

// ${title}
// 一句话：${summary}
// 核心功能：
${features}
export default function App() {
  return (
    <main className="app">
      <header>
        <h1>${title}</h1>
        <p className="sub">${summary}</p>
      </header>
      <section className="panel">
        <p>这里是你的应用主界面。请在下方实现功能：</p>
        <ul>
${plan.features.map((f) => `          <li>${f}</li>`).join('\n')}
        </ul>
      </section>
    </main>
  );
}`,
    'src/index.css': `:root {
  --bg: #f5f5fb;
  --card: #ffffff;
  --text: #17171f;
  --muted: #6e6e80;
  --border: #e6e6f0;
  --accent: #6d5efc;
  --accent-soft: #ecebff;
  --radius: 18px;
  --shadow: 0 12px 32px -14px rgba(20, 20, 40, .22);
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  background: var(--bg);
  color: var(--text);
  min-height: 100vh;
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif;
  padding: 28px 16px 64px;
}
.app { max-width: 640px; margin: 0 auto; }
h1 { font-size: 22px; margin: 0; letter-spacing: -.02em; }
.sub { color: var(--muted); font-size: 13px; margin-top: 4px; }
.panel {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 20px;
  box-shadow: var(--shadow);
  margin-top: 20px;
}
.panel ul { padding-left: 18px; color: var(--muted); line-height: 1.7; }
`.trim(),
  };
}
