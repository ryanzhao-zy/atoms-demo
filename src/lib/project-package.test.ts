import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProjectPackage,
  ensureModuleEntry,
  isMultiFileProject,
  isReactProject,
  projectZipName,
} from './project-package.ts';

const REACT_FILES = {
  'index.html': '<!doctype html><html><body><div id="root"></div><script src="/src/main.tsx"></script></body></html>',
  'src/main.tsx': "import { createRoot } from 'react-dom/client';",
  'src/App.tsx': 'export default function App() { return null; }',
  'src/index.css': 'body{margin:0}',
};

test('ensureModuleEntry: 入口脚本补 type="module"，已有 type 不重复添加', () => {
  assert.ok(ensureModuleEntry('<script src="/src/main.tsx"></script>').includes('type="module"'));
  const once = ensureModuleEntry('<script src="/src/main.tsx"></script>');
  assert.equal(ensureModuleEntry(once), once);
  assert.equal(
    ensureModuleEntry('<script type="text/plain" src="x.js"></script>'),
    '<script type="text/plain" src="x.js"></script>',
  );
  assert.ok(!ensureModuleEntry('<link href="/a.css">').includes('module'));
});

test('buildProjectPackage: React 工程导出可独立运行的目录（含骨架与 preview.html）', () => {
  const entries = buildProjectPackage({
    files: REACT_FILES,
    html: '<!doctype html><h1>x</h1>',
    title: '极简待办',
    version: 3,
  });
  assert.ok(isReactProject(REACT_FILES) && isMultiFileProject(REACT_FILES));
  assert.deepEqual(
    Object.keys(entries).sort(),
    [
      '.gitignore',
      'README.md',
      'index.html',
      'package.json',
      'preview.html',
      'src/App.tsx',
      'src/index.css',
      'src/main.tsx',
      'tsconfig.json',
      'vite.config.ts',
    ].sort(),
  );
  assert.ok(entries['index.html'].includes('type="module"'), 'Vite 入口必须带 type=module');

  const pkg = JSON.parse(entries['package.json']);
  assert.equal(pkg.scripts.dev, 'vite');
  assert.ok(pkg.dependencies?.react && pkg.dependencies?.['react-dom'], 'React 工程应声明 react 依赖');
  assert.ok(pkg.devDependencies?.['@vitejs/plugin-react'], '应带 @vitejs/plugin-react');
  assert.ok(entries['vite.config.ts'].includes('plugin-react'));
  assert.ok(entries['tsconfig.json'].includes('"jsx": "react-jsx"'));
  assert.ok(entries['README.md'].includes('npm run dev'));
  assert.equal(entries['preview.html'], '<!doctype html><h1>x</h1>');

  // 源码文件集不应被写进 files_json 之外的地方：骨架只存在于导出结果
  assert.equal(Object.keys(REACT_FILES).length, 4);
});

test('buildProjectPackage: 原生 JS 工程不引 React 依赖，也不生成 tsconfig', () => {
  const vanilla = {
    'index.html': '<!doctype html><body><script src="/src/main.js"></script></body>',
    'src/main.js': "console.log('hi');",
  };
  const entries = buildProjectPackage({ files: vanilla, title: '小工具', version: 1 });
  const pkg = JSON.parse(entries['package.json']);
  assert.equal(pkg.dependencies, undefined);
  assert.ok(!('tsconfig.json' in entries), '无 ts 源文件时不给 tsconfig');
  assert.ok(!entries['vite.config.ts'].includes('plugin-react'));
  assert.ok(entries['index.html'].includes('type="module"'));
});

test('projectZipName: 用项目标题与版本号命名，非法字符被清理', () => {
  assert.equal(projectZipName('极简/待办 清单', 2), '极简-待办-清单-v2.zip');
  assert.equal(projectZipName('', 5), 'nucleus-app-v5.zip');
});
