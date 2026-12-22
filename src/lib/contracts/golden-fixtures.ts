/**
 * 契约黄金集 fixtures（ADR-002「golden fixtures 收敛在 src/lib/contracts/」）。
 * 固定输入 + 期望输出，作为解析 / 校验 / 编排回归的金标准；用例编号只增不改，
 * 破坏性契约变更需同步 ADR-002 与 `docs/06-golden-test-cases.md`。
 */
export const GOLDEN_FIXTURES_VERSION = 1;

export interface TriageFixture {
  id: string;
  input: string;
  expect: { complexity: 'simple' | 'standard' | 'complex'; roles: string[]; skipped: string[]; summary: string };
}

export const triageFixtures: TriageFixture[] = [
  {
    id: 'TRIAGE-01-complex-fenced',
    input:
      '```json\n' +
      JSON.stringify(
        {
          complexity: 'complex',
          roles: [
            { id: 'emma', reason: '把需求收敛为规格' },
            { id: 'bob', reason: '复杂需求需要架构蓝图' },
            { id: 'alex', reason: '实现并交付' },
            { id: 'hacker', reason: '非法角色应被过滤' },
          ],
          skipped: [
            { id: 'bob', reason: '重复出现' },
            { id: 'iris', reason: '不在可选角色' },
          ],
          summary: 'Emma 规划、Bob 出蓝图、Alex 构建',
        },
        null,
        2,
      ) +
      '\n```',
    expect: {
      complexity: 'complex',
      roles: ['emma', 'bob', 'alex'],
      skipped: ['bob'],
      summary: 'Emma 规划、Bob 出蓝图、Alex 构建',
    },
  },
  {
    id: 'TRIAGE-02-standard-missing-required',
    input: '{"complexity":"standard","roles":[{"id":"bob","reason":"蓝图"}]}',
    expect: { complexity: 'standard', roles: ['emma', 'bob', 'alex'], skipped: [], summary: '已按需组建团队' },
  },
  {
    id: 'TRIAGE-03-invalid-fallback',
    input: 'not json at all',
    expect: { complexity: 'simple', roles: ['emma', 'alex'], skipped: [], summary: '默认由 Emma 规划、Alex 构建' },
  },
  {
    id: 'TRIAGE-04-invalid-complexity-fallback',
    input: '{"complexity":"weird","roles":[{"id":"alex","reason":"构建"}]}',
    expect: { complexity: 'simple', roles: ['emma', 'alex'], skipped: [], summary: '已按需组建团队' },
  },
];

export interface PlanFixture {
  id: string;
  prompt: string;
  input: string;
  expect: { title: string; summary: string; features: string[]; interactions: string[] };
}

export const planFixtures: PlanFixture[] = [
  {
    id: 'PLAN-01-fenced-valid',
    prompt: '做一个记账本',
    input:
      '```json\n{"title":"记账本","summary":"记录每天收支","features":["记一笔",2," 按月统计 "],"interactions":["回车添加"]}\n```',
    expect: {
      title: '记账本',
      summary: '记录每天收支',
      features: ['记一笔', '按月统计'],
      interactions: ['回车添加'],
    },
  },
  {
    id: 'PLAN-02-malformed-fallback',
    prompt: '做一个记账本，可以记录收支',
    input: '我不知道怎么规划',
    expect: {
      title: '记账本',
      summary: '做一个记账本，可以记录收支',
      features: [],
      interactions: [],
    },
  },
  {
    id: 'PLAN-03-bounds-truncation',
    prompt: '做一个超长标题的测试',
    input: JSON.stringify({
      title: 'T'.repeat(30),
      summary: 'S'.repeat(70),
      features: Array.from({ length: 8 }, (_, i) => `f${i + 1}`),
      interactions: Array.from({ length: 7 }, (_, i) => `i${i + 1}`),
    }),
    expect: {
      title: 'T'.repeat(20),
      summary: 'S'.repeat(60),
      features: ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'],
      interactions: ['i1', 'i2', 'i3', 'i4', 'i5'],
    },
  },
];

export interface BlueprintFixture {
  id: string;
  input: string;
  expect: {
    pages: { name: string; purpose: string }[];
    dataModel: { name: string; fields: string[] }[];
    interactions: { name: string; behavior: string }[];
    techNotes: string[];
  } | null;
}

export const blueprintFixtures: BlueprintFixture[] = [
  {
    id: 'BLUEPRINT-01-valid',
    input: JSON.stringify({
      pages: [
        { name: '主页', purpose: '列表与筛选' },
        { name: '统计', purpose: '月度汇总' },
      ],
      dataModel: [{ name: 'items', fields: ['id', 'text', 1, 'done'] }],
      interactions: [{ name: '添加', behavior: '回车提交' }],
      techNotes: ['localStorage', 'CSS 变量', 3],
    }),
    expect: {
      pages: [
        { name: '主页', purpose: '列表与筛选' },
        { name: '统计', purpose: '月度汇总' },
      ],
      dataModel: [{ name: 'items', fields: ['id', 'text', 'done'] }],
      interactions: [{ name: '添加', behavior: '回车提交' }],
      techNotes: ['localStorage', 'CSS 变量'],
    },
  },
  { id: 'BLUEPRINT-02-empty-object', input: '{}', expect: null },
  { id: 'BLUEPRINT-03-invalid', input: 'oops', expect: null },
];

export interface PlanEditFixture {
  id: string;
  input: unknown;
  expect: { title: string; summary: string; features: string[]; interactions: string[] } | null;
}

export const planEditFixtures: PlanEditFixture[] = [
  {
    id: 'PLANEDIT-01-trim-and-filter',
    input: { title: ' 新标题 ', summary: ' 新简介 ', features: ['a', ' ', 'b'], interactions: ['x'] },
    expect: { title: '新标题', summary: '新简介', features: ['a', 'b'], interactions: ['x'] },
  },
  {
    id: 'PLANEDIT-02-title-only',
    input: { title: '只有标题' },
    expect: { title: '只有标题', summary: '只有标题', features: [], interactions: [] },
  },
  { id: 'PLANEDIT-03-empty-object', input: {}, expect: null },
  { id: 'PLANEDIT-04-not-object', input: 'nope', expect: null },
];

export interface VerifyFixture {
  id: string;
  /** 覆盖默认 baseHtml；支持 `{{base}}` 占位 */
  html?: string;
  replace?: { from: string; to: string }[];
  stripScript?: boolean;
  padBody?: number;
  expect: {
    ok: boolean;
    issues: { code: string; severity: 'blocker' | 'warning' }[];
    htmlIsNull?: boolean;
    normalizedIncludes?: string[];
  };
}

export const verifyBaseHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>黄金集示例应用</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 24px; }
    form { display: flex; gap: 8px; }
    ul { padding-left: 20px; }
  </style>
</head>
<body>
  <h1>待办清单</h1>
  <form id="form">
    <input id="input" placeholder="添加一项…" />
    <button type="submit">添加</button>
    <button type="button" id="clear">清除已完成</button>
  </form>
  <ul id="list"></ul>
  <script>
    var form = document.getElementById('form');
    var input = document.getElementById('input');
    var list = document.getElementById('list');
    var KEY = 'golden-todo';
    var items = [];
    try { items = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { items = []; }
    function render() {
      list.innerHTML = items.map(function (t) { return '<li>' + t + '</li>'; }).join('');
      localStorage.setItem(KEY, JSON.stringify(items));
    }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = input.value.trim();
      if (!v) return;
      items.push(v);
      input.value = '';
      render();
    });
    document.getElementById('clear').addEventListener('click', function () {
      items = [];
      render();
    });
    render();
  </script>
  <!-- golden fixture padding (keeps the document above the 1.5KB minimum):
  This fixed sample document is used by the contract golden set to exercise extraction,
  normalization and the nine static checks. It intentionally contains no external scripts,
  no external stylesheets, no placeholder words and at least two buttons plus one input.
  The local persistence helper is wrapped in try/catch so the runtime probe stays quiet.
  Padding 01: lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor
  Padding 02: incididunt ut labore et dolore magna aliqua ut enim ad minim veniam quis
  Padding 03: nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat
  Padding 04: duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore
  Padding 05: eu fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt
  Padding 06: in culpa qui officia deserunt mollit anim id est laborum sed ut perspiciatis
  Padding 07: unde omnis iste natus error sit voluptatem accusantium doloremque laudantium
  Padding 08: totam rem aperiam eaque ipsa quae ab illo inventore veritatis et quasi
  -->
</body>
</html>`;

export const verifyFixtures: VerifyFixture[] = [
  {
    id: 'VERIFY-01-valid',
    expect: { ok: true, issues: [] },
  },
  {
    id: 'VERIFY-02-missing-viewport-autofill',
    replace: [{ from: '<meta name="viewport" content="width=device-width, initial-scale=1">\n', to: '' }],
    expect: { ok: true, issues: [], normalizedIncludes: ['name="viewport"'] },
  },
  {
    id: 'VERIFY-03-not-html',
    html: 'hello world',
    expect: { ok: false, issues: [{ code: 'INVALID_HTML', severity: 'blocker' }], htmlIsNull: true },
  },
  {
    id: 'VERIFY-04-external-script',
    replace: [{ from: '<script>', to: '<script src="https://cdn.example.com/lib.js"></script>\n  <script>' }],
    expect: { ok: false, issues: [{ code: 'EXTERNAL_SCRIPT', severity: 'blocker' }] },
  },
  {
    id: 'VERIFY-05-external-style',
    replace: [{ from: '</head>', to: '<link rel="stylesheet" href="https://cdn.example.com/app.css">\n</head>' }],
    expect: { ok: false, issues: [{ code: 'EXTERNAL_STYLE', severity: 'blocker' }] },
  },
  {
    id: 'VERIFY-06-no-script',
    stripScript: true,
    expect: { ok: false, issues: [{ code: 'NO_SCRIPT', severity: 'blocker' }] },
  },
  {
    id: 'VERIFY-07-too-small',
    html: '<!doctype html><html><head><meta charset="utf-8"></head><body><h1>小应用</h1><input><button>添加</button><button>清除</button><script>document.title=\'ok\';</script></body></html>',
    expect: { ok: false, issues: [{ code: 'TOO_SMALL', severity: 'blocker' }] },
  },
  {
    id: 'VERIFY-08-warnings-not-blocking',
    replace: [
      { from: '<button type="submit">添加</button>', to: '' },
      { from: '<button type="button" id="clear">清除已完成</button>', to: '' },
      { from: '<input id="input" placeholder="添加一项…" />', to: '' },
      { from: '<h1>待办清单</h1>', to: '<h1>待办清单 TODO</h1>' },
    ],
    expect: {
      ok: true,
      issues: [
        { code: 'FEW_CONTROLS', severity: 'warning' },
        { code: 'PLACEHOLDER', severity: 'warning' },
      ],
    },
  },
  {
    id: 'VERIFY-09-too-large-warning',
    padBody: 82_000,
    expect: { ok: true, issues: [{ code: 'TOO_LARGE', severity: 'warning' }] },
  },
  {
    id: 'VERIFY-10-fenced-extraction',
    html: '```html\n{{base}}\n```',
    expect: { ok: true, issues: [], normalizedIncludes: ['<!doctype html>'] },
  },
];
