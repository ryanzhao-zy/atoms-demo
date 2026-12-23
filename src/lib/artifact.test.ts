import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatProjectText, parseProjectText, resolveProjectFile, entryScriptFromHtml } from './artifact.ts';
import { buildProjectArtifact } from './build.ts';
import { validateArtifactStatic } from './verify.ts';
import { buildMockProjectFiles } from './llm/mock-template.ts';

test('parseProjectText: 围栏抽取、扩展名与 index 解析、入口脚本抽取', () => {
  const files = {
    'index.html': '<!doctype html><html><body><div id="app"></div><script src="/src/main.js"></script></body></html>',
    'src/main.js': "import './style.css';\nimport { render } from './render';\nrender();",
    'src/render.jsx': 'export function render() {}',
    'src/style.css': 'body{color:#111}',
  };
  const parsed = parseProjectText(formatProjectText(files));
  assert.deepEqual(Object.keys(parsed!).sort(), Object.keys(files).sort());
  assert.equal(parsed!['src/main.js'], files['src/main.js']);

  assert.equal(entryScriptFromHtml(files['index.html']), 'src/main.js');
  assert.equal(entryScriptFromHtml('<script src="https://cdn.example.com/x.js"></script>'), null);
  assert.equal(resolveProjectFile('src', './render', files), 'src/render.jsx');
  assert.equal(resolveProjectFile('src', './style.css', files), 'src/style.css');
  assert.equal(resolveProjectFile('src', './missing', files), null);
});

test('parseProjectText: 兼容模型写 </file> 收尾标记，不混进源码', () => {
  const files = buildMockProjectFiles({ title: '待办清单', prompt: '做一个待办清单' });
  // 真实模型（qwen）有时会给每个文件补一行收尾标记：`</file>` 或带路径的 `</file:src/App.tsx>`
  const withClosers =
    '```project\n' +
    Object.keys(files)
      .map((name, i) => `<file:${name}>\n${files[name]}\n${i % 2 === 0 ? '</file>' : `</file:${name}>`}`)
      .join('\n') +
    '\n```';

  const parsed = parseProjectText(withClosers);
  assert.ok(parsed, '应解析出多文件工程');
  assert.deepEqual(Object.keys(parsed).sort(), Object.keys(files).sort());
  for (const [name, content] of Object.entries(parsed!)) {
    assert.ok(!content.includes('</file'), `${name}: 收尾标记不应留在源码里`);
    assert.equal(content.replace(/\s+$/, ''), files[name].replace(/\s+$/, ''), `${name}: 源码内容应保持不变`);
  }
});

test('validateArtifactStatic: 带 </file> 收尾标记的工程仍可构建并通过契约校验', async () => {
  const files = buildMockProjectFiles({ title: '待办清单', prompt: '做一个待办清单' });
  const withClosers =
    '```project\n' +
    Object.keys(files)
      .map((name) => `<file:${name}>\n${files[name]}\n</file>`)
      .join('\n') +
    '\n```';

  const r = await validateArtifactStatic(withClosers);
  assert.equal(r.report.ok, true, r.report.issues.map((i) => `${i.code}:${i.message}`).join('\n'));
  assert.ok(r.html && /<\/script>/.test(r.html), 'React 工程应打包为内联脚本');
  assert.deepEqual(Object.keys(r.files ?? {}).sort(), Object.keys(files).sort());
});

test('buildProjectArtifact: 不把产物源码里的 $& / $1 当作替换引用展开', async () => {
  const files = {
    'index.html':
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>t</title></head><body><div id="app"></div><script src="/src/main.js"></script></body></html>',
    'src/main.js': "const marker = 'keep$&and$1and$`';\ndocument.getElementById('app').textContent = marker;",
  };
  // react-dom 内含 `.replace(re, '$&/')`：字符串替换会把 `$&` 展开成被匹配的 <script src> 标签本身
  const built = await buildProjectArtifact(files);
  assert.ok(built.html.includes('keep$&and$1and$`'), '产物里的 $& / $1 必须原样保留');
  assert.ok(!built.html.includes('src="/src/main.js"'), '入口 script 标签应被内联替换，不得残留');
});
