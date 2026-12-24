import { test } from 'node:test';
import assert from 'node:assert/strict';
import { issueFixHints, validateArtifactStatic, validateHtmlStatic } from './verify.ts';
import { applyMockProjectEdit, applyMockProjectHeal, buildMockProjectFiles } from './llm/mock-template.ts';
import { formatProjectText } from './artifact.ts';

const GOOD = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>t</title><style>
body{font-family:sans-serif;background:#fff;color:#111;padding:24px} .card{border:1px solid #ddd;border-radius:12px;padding:16px}
button{padding:8px 14px;border-radius:8px;border:0;background:#6d5efc;color:#fff} input{padding:8px;border:1px solid #ddd;border-radius:8px}
${'.x{color:#333}'.repeat(70)}
</style></head><body><main><h1>清单</h1><div class="card"><input id="a" placeholder="添加"><button id="b" type="button">添加</button><button id="c" type="button">清除</button></div><ul id="list"></ul></main><script>
const KEY='k'; let items=[]; try{items=JSON.parse(localStorage.getItem(KEY)||'[]')}catch(e){}
function render(){document.getElementById('list').innerHTML=items.map(i=>'<li>'+i+'</li>').join('')}
document.getElementById('b').onclick=function(){items.push(document.getElementById('a').value);localStorage.setItem(KEY,JSON.stringify(items));render()};
document.getElementById('c').onclick=function(){items=[];localStorage.setItem(KEY,'[]');render()};render();
</script></body></html>`;

test('validateHtmlStatic: 合格产物通过（无 blocker）', () => {
  const r = validateHtmlStatic('```html\n' + GOOD + '\n```');
  assert.equal(r.report.ok, true);
  assert.ok(r.html && r.html.startsWith('<!doctype html>'));
  assert.equal(r.report.issues.filter((i) => i.severity === 'blocker').length, 0);
});

test('validateHtmlStatic: 没有 HTML 返回 INVALID_HTML', () => {
  const r = validateHtmlStatic('抱歉，我无法完成');
  assert.equal(r.report.ok, false);
  assert.equal(r.html, null);
  assert.equal(r.report.issues[0].code, 'INVALID_HTML');
});

test('validateHtmlStatic: 外部脚本 / 外部样式被拦截', () => {
  const withExt = GOOD.replace(
    '</head>',
    '<script src="https://cdn.example.com/x.js"></script><link rel="stylesheet" href="https://cdn.example.com/a.css"></head>',
  );
  const r = validateHtmlStatic(withExt);
  assert.equal(r.report.ok, false);
  const codes = r.report.issues.map((i) => i.code);
  assert.ok(codes.includes('EXTERNAL_SCRIPT'));
  assert.ok(codes.includes('EXTERNAL_STYLE'));
});

test('validateHtmlStatic: 缺 script / 过短被拦截；TODO 只是 warning', () => {
  const noScript = GOOD.replace(/<script>[\s\S]*?<\/script>/, '');
  assert.ok(validateHtmlStatic(noScript).report.issues.some((i) => i.code === 'NO_SCRIPT'));

  const tiny =
    '<!doctype html><html><head><script>1</script></head><body><button>a</button><button>b</button><input></body></html>';
  const tinyRes = validateHtmlStatic(tiny);
  assert.equal(tinyRes.report.ok, false);
  assert.ok(tinyRes.report.issues.some((i) => i.code === 'TOO_SMALL'));

  const withTodo = GOOD.replace('<h1>清单</h1>', '<h1>清单</h1><!-- TODO -->');
  const todoRes = validateHtmlStatic(withTodo);
  assert.equal(todoRes.report.ok, true);
  assert.ok(todoRes.report.issues.some((i) => i.code === 'PLACEHOLDER' && i.severity === 'warning'));
});

test('issueFixHints: CDN React 壳（EXTERNAL_SCRIPT + TOO_SMALL）给出改走路线 A 的指引', () => {
  // 真实模型跑偏的典型形态：单 HTML 只挂 #root + CDN 引 React，产物只有几百字节
  const cdnShell =
    '```html\n<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>2048</title>' +
    '<script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>' +
    '</head><body><div id="root"></div></body></html>\n```';
  const r = validateHtmlStatic(cdnShell);
  assert.equal(r.report.ok, false);
  const blockers = r.report.issues.filter((i) => i.severity === 'blocker');
  assert.ok(blockers.some((i) => i.code === 'EXTERNAL_SCRIPT'));
  assert.ok(blockers.some((i) => i.code === 'TOO_SMALL'));

  const hints = issueFixHints(r.report.issues);
  assert.ok(hints.includes('EXTERNAL_SCRIPT'));
  assert.ok(hints.includes('路线 A'));
  assert.ok(hints.includes('react-dom/client'));
  assert.ok(hints.includes('TOO_SMALL'));

  // 仅 warning / 未知错误码不产生指引
  assert.equal(issueFixHints([{ code: 'PLACEHOLDER', severity: 'warning', message: 'x' }]), '');
  assert.equal(issueFixHints([{ code: 'RUNTIME_ERROR', severity: 'blocker', message: 'boom' }]), '');
});

test('validateHtmlStatic: 自动补齐 viewport 不重复', () => {
  const bare = GOOD.replace('<meta name="viewport" content="width=device-width, initial-scale=1">', '');
  const r = validateHtmlStatic(bare);
  assert.equal(r.report.ok, true);
  assert.equal(r.html?.match(/name="viewport"/g)?.length, 1);
});

const REACT_PROJECT = [
  '```project',
  '<file:index.html>',
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>清单</title></head><body><div id="root"></div><script src="/src/main.tsx"></script></body></html>`,
  '<file:src/main.tsx>',
  `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

const el = document.getElementById('root');
if (el) createRoot(el).render(<StrictMode><App /></StrictMode>);`,
  '<file:src/App.tsx>',
  `import { useEffect, useState } from 'react';
import './index.css';

export default function App() {
  const [items, setItems] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('k') || '[]');
      if (Array.isArray(saved)) setItems(saved);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    try { localStorage.setItem('k', JSON.stringify(items)); } catch { /* ignore */ }
  }, [items]);
  return (
    <main>
      <h1>待办清单</h1>
      <input id="a" placeholder="添加" />
      <button id="b" onClick={() => setItems((v) => [...v, (document.getElementById('a') as HTMLInputElement)?.value || '']) }>添加</button>
      <button id="c" onClick={() => setItems([])}>清除</button>
      <ul id="list">{items.map((i, idx) => <li key={idx}>{i}</li>)}</ul>
    </main>
  );
}`,
  '<file:src/index.css>',
  `body{font-family:sans-serif;width:min(100%, 640px);margin:0 auto;padding:16px}
button{padding:8px 14px;border-radius:8px;border:0;background:#6d5efc;color:#fff}
input{padding:8px;border:1px solid #ddd;border-radius:8px}
${'.x{color:#333}'.repeat(60)}`,
  '```',
].join('\n');

test('validateArtifactStatic: 多文件 React 工程构建通过且返回 files', async () => {
  const r = await validateArtifactStatic(REACT_PROJECT);
  assert.equal(r.report.ok, true, r.report.issues.map((i) => `${i.code}:${i.message}`).join('\n'));
  assert.equal(r.report.stage, 'static');
  assert.ok(r.html && r.html.startsWith('<!doctype html>'), '构建产物应是单 HTML 文档');
  assert.ok(r.html && /<\/script>/.test(r.html), '构建产物应内联打包脚本');
  const skeleton = (r.html ?? '').replace(/<script\b[\s\S]*?<\/script>/gi, '');
  assert.ok(!/<script\b[^>]*\bsrc\s*=\s*["']/.test(skeleton), '入口 src script 应被替换为内联');
  assert.deepEqual(Object.keys(r.files ?? {}).sort(), ['index.html', 'src/App.tsx', 'src/index.css', 'src/main.tsx']);
});

test('validateArtifactStatic: 缺 index.html 的工程返回 BUILD_FAILED', async () => {
  const noIndex = '```project\n<file:src/x.ts>\nconsole.log(1)\n```';
  const r = await validateArtifactStatic(noIndex);
  assert.equal(r.report.ok, false);
  assert.ok(r.report.issues.some((i) => i.code === 'BUILD_FAILED' && i.severity === 'blocker'));
  assert.ok(r.files && 'src/x.ts' in r.files, '构建失败时 files 应保留给模型回灌');
});

test('validateArtifactStatic: 工程构建失败返回 BUILD_FAILED blocker（保留 files 回灌）', async () => {
  const broken =
    '```project\n<file:index.html>\n' +
    '<!doctype html><html><body><div id="root"></div><script src="/src/main.tsx"></script></body></html>' +
    '\n<file:src/main.tsx>\nimport { Missing } from "./nope";\nconsole.log(Missing);\n```';
  const r = await validateArtifactStatic(broken);
  assert.equal(r.report.ok, false);
  assert.ok(r.report.issues.some((i) => i.code === 'BUILD_FAILED' && i.severity === 'blocker'));
  assert.ok(r.files && 'src/main.tsx' in r.files, '构建失败时 files 应保留给模型回灌');
});

test('validateArtifactStatic: 原生 JS 多文件工程可构建', async () => {
  const vanilla = [
    '```project',
    '<file:index.html>',
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>待办清单</title></head><body>
<h1>待办清单</h1>
<input id="a" placeholder="输入待办" />
<button id="b" type="button">添加</button>
<button id="c" type="button">清空</button>
<ul id="list"></ul>
<script src="app.js"></script></body></html>`,
    '<file:app.js>',
    `const input = document.getElementById('a');
const list = document.getElementById('list');
const addBtn = document.getElementById('b');
const clearBtn = document.getElementById('c');
function render(items) {
  list.innerHTML = '';
  for (const it of items) {
    const li = document.createElement('li');
    li.textContent = it;
    list.appendChild(li);
  }
}
function load() {
  try {
    const raw = localStorage.getItem('todos');
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}
function save(items) { try { localStorage.setItem('todos', JSON.stringify(items)); } catch {} }
addBtn.onclick = () => {
  const v = input.value.trim();
  if (!v) return;
  const items = load();
  items.push(v);
  save(items);
  render(items);
  input.value = '';
};
clearBtn.onclick = () => { save([]); render([]); };
addBtn.click();`,
    '```',
  ].join('\n');
  const r = await validateArtifactStatic(vanilla);
  assert.equal(r.report.ok, true, r.report.issues.map((i) => `${i.code}:${i.message}`).join('\n'));
  assert.ok(r.html && /<\/script>/.test(r.html));
  assert.deepEqual(Object.keys(r.files ?? {}).sort(), ['app.js', 'index.html']);
});

// ─── Mock 模式多文件升级：默认单 HTML 兼容，可选 ```project 围栏（标准 React 工程） ───

test('mock 多文件: buildMockProjectFiles 产物可构建且通过契约校验', async () => {
  const files = buildMockProjectFiles({ title: '待办清单', prompt: '做一个待办清单' });
  const keys = Object.keys(files).sort();
  assert.deepEqual(keys, ['index.html', 'src/App.tsx', 'src/index.css', 'src/main.tsx']);
  assert.ok(files['index.html'].includes('<script src="/src/main.tsx"></script>'));

  const r = await validateArtifactStatic(formatProjectText(files));
  assert.equal(r.report.ok, true, r.report.issues.map((i) => `${i.code}:${i.message}`).join('\n'));
  assert.equal(r.report.stage, 'static');
  assert.ok(r.html && /<\/script>/.test(r.html), 'React 工程应打包为内联脚本');
  assert.deepEqual(Object.keys(r.files ?? {}).sort(), keys, 'files 元数据应完整保留');
});

test('mock 多文件: edit 注入 bug / 样式，heal 闭环移除，保持可构建', async () => {
  const files = buildMockProjectFiles({ title: '待办清单', prompt: '做一个待办清单' });

  // 多文件 edit：注入模拟 bug + 暗色样式
  const edited = applyMockProjectEdit(files, '切换成暗色主题并且加一个 bug');
  assert.ok(edited['index.html'].includes('id="mock-dark"'));

  let r = await validateArtifactStatic(formatProjectText(edited));
  assert.equal(r.report.ok, true, r.report.issues.map((i) => `${i.code}:${i.message}`).join('\n'));
  assert.ok(r.html && r.html.includes('id="mock-bug"'), '构建产物应保留注入的模拟错误脚本');

  // 多文件 heal：自愈移除 bug，保留非 bug 改动
  const healed = applyMockProjectHeal(edited);
  assert.equal(healed.fixed, true);
  assert.ok(!healed.files['index.html'].includes('id="mock-bug"'), '自愈后应移除模拟错误脚本');
  assert.ok(healed.files['index.html'].includes('id="mock-dark"'), '非 bug 改动应保留');

  r = await validateArtifactStatic(formatProjectText(healed.files));
  assert.equal(r.report.ok, true, r.report.issues.map((i) => `${i.code}:${i.message}`).join('\n'));
  assert.ok(r.html && !r.html.includes('id="mock-bug"'));

  // heal no-op：无 bug 时不重复自愈
  const noop = applyMockProjectHeal(healed.files);
  assert.equal(noop.fixed, false);
});

test('mock 多文件: 持续 edit/heal 后仍能通过契约校验（多轮迭代闭环）', async () => {
  let files = buildMockProjectFiles({ title: '待办清单', prompt: '做一个待办清单' });
  for (let i = 0; i < 3; i += 1) {
    files = applyMockProjectEdit(files, i % 2 === 0 ? '切换成暗色主题' : '加一个 bug');
    if (i % 2 === 1) {
      const healed = applyMockProjectHeal(files);
      files = healed.files;
    }
  }
  const r = await validateArtifactStatic(formatProjectText(files));
  assert.equal(r.report.ok, true, r.report.issues.map((i) => `${i.code}:${i.message}`).join('\n'));
  assert.ok(r.html && /<\/script>/.test(r.html));
});
