import { escapeHtml } from '../html.ts';

interface Palette {
  name: string;
  accent: string;
  accentSoft: string;
  bg: string;
  card: string;
  text: string;
  muted: string;
  border: string;
}

const PALETTES: Palette[] = [
  {
    name: 'violet',
    accent: '#6d5efc',
    accentSoft: '#ecebff',
    bg: '#f5f5fb',
    card: '#ffffff',
    text: '#17171f',
    muted: '#6e6e80',
    border: '#e6e6f0',
  },
  {
    name: 'teal',
    accent: '#0f9b8e',
    accentSoft: '#d5f5f0',
    bg: '#f3faf9',
    card: '#ffffff',
    text: '#10201e',
    muted: '#5f7370',
    border: '#dcecea',
  },
  {
    name: 'amber',
    accent: '#d97706',
    accentSoft: '#fef0d6',
    bg: '#fbf8f1',
    card: '#ffffff',
    text: '#221a0f',
    muted: '#7a6a55',
    border: '#efe5d2',
  },
  {
    name: 'rose',
    accent: '#e11d63',
    accentSoft: '#ffe3ec',
    bg: '#fbf5f7',
    card: '#ffffff',
    text: '#221218',
    muted: '#7c6470',
    border: '#f0dde4',
  },
  {
    name: 'blue',
    accent: '#2563eb',
    accentSoft: '#e3ecff',
    bg: '#f4f7fc',
    card: '#ffffff',
    text: '#111827',
    muted: '#64748b',
    border: '#e2e8f0',
  },
];

export function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * Mock 模式生成的示例应用（仅用于无 API Key 时跑通全流程）。
 * 结构：可交互的清单应用，带分类 / 筛选 / 统计 / localStorage 持久化。
 */
export function buildMockApp(opts: { title: string; prompt: string }): string {
  const p = PALETTES[hashString(opts.prompt + opts.title) % PALETTES.length];
  const title = escapeHtml(opts.title);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  :root {
    --bg: ${p.bg}; --card: ${p.card}; --text: ${p.text}; --muted: ${p.muted};
    --border: ${p.border}; --accent: ${p.accent}; --accent-soft: ${p.accentSoft};
    --radius: 18px; --shadow: 0 12px 32px -14px rgba(20, 20, 40, .22);
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    background: var(--bg); color: var(--text); min-height: 100vh;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif;
    display: flex; justify-content: center; padding: 28px 16px 64px;
  }
  .app { width: 100%; max-width: 560px; }
  header { display: flex; align-items: center; gap: 12px; margin-bottom: 20px; }
  .logo {
    width: 46px; height: 46px; flex: none; border-radius: 15px; background: var(--accent); color: #fff;
    display: grid; place-items: center; font-size: 21px; box-shadow: var(--shadow);
  }
  h1 { font-size: 22px; margin: 0; letter-spacing: -.02em; }
  .sub { color: var(--muted); font-size: 13px; margin-top: 3px; }
  .counter {
    margin-left: auto; background: var(--accent-soft); color: var(--accent); font-weight: 700; font-size: 13px;
    padding: 6px 12px; border-radius: 999px; white-space: nowrap;
  }
  .composer {
    background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 10px;
    display: flex; gap: 8px; box-shadow: var(--shadow); flex-wrap: wrap;
  }
  .composer input[type="text"] {
    flex: 1 1 180px; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--text);
    font-size: 15px; padding: 8px 10px;
  }
  .composer select {
    border: 1px solid var(--border); background: var(--bg); color: var(--text); border-radius: 10px;
    padding: 0 10px; font-size: 13px; outline: 0;
  }
  .composer button {
    border: 0; background: var(--accent); color: #fff; border-radius: 12px; padding: 10px 18px;
    font-size: 14px; font-weight: 600; cursor: pointer; transition: transform .12s ease, opacity .12s ease;
  }
  .composer button:hover { opacity: .9; }
  .composer button:active { transform: scale(.97); }
  .filters { display: flex; gap: 8px; margin: 16px 0 12px; flex-wrap: wrap; align-items: center; }
  .tab {
    border: 1px solid var(--border); background: transparent; color: var(--muted); border-radius: 999px;
    padding: 6px 14px; font-size: 13px; cursor: pointer; transition: all .15s ease;
  }
  .tab.active { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
  ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
  li {
    display: flex; align-items: center; gap: 12px; background: var(--card); border: 1px solid var(--border);
    border-radius: 14px; padding: 12px 14px; animation: pop .18s ease both;
  }
  @keyframes pop { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
  .check {
    width: 22px; height: 22px; flex: none; border-radius: 7px; border: 2px solid var(--border); background: transparent;
    cursor: pointer; display: grid; place-items: center; color: #fff; font-size: 13px; transition: all .15s ease;
  }
  li.done .check { background: var(--accent); border-color: var(--accent); }
  .txt { flex: 1; min-width: 0; font-size: 15px; line-height: 1.4; word-break: break-word; }
  li.done .txt { color: var(--muted); text-decoration: line-through; }
  .cat { font-size: 11px; color: var(--accent); background: var(--accent-soft); border-radius: 999px; padding: 3px 9px; font-weight: 600; }
  .del { border: 0; background: transparent; color: var(--muted); cursor: pointer; font-size: 16px; padding: 4px 6px; border-radius: 8px; }
  .del:hover { color: #e5484d; background: rgba(229, 72, 77, .1); }
  .empty { text-align: center; color: var(--muted); padding: 36px 12px; font-size: 14px; }
  .empty strong { display: block; font-size: 28px; margin-bottom: 8px; }
  footer { display: flex; align-items: center; justify-content: space-between; margin-top: 16px; color: var(--muted); font-size: 13px; }
  .link-btn { border: 0; background: transparent; color: var(--accent); cursor: pointer; font-size: 13px; font-weight: 600; padding: 4px 6px; }
  .link-btn:disabled { color: var(--muted); opacity: .5; cursor: not-allowed; }
  .toast {
    position: fixed; left: 50%; bottom: 22px; transform: translate(-50%, 12px); background: #111827; color: #fff;
    padding: 9px 16px; border-radius: 999px; font-size: 13px; opacity: 0; pointer-events: none;
    transition: all .2s ease; max-width: 88vw;
  }
  .toast.show { opacity: .95; transform: translate(-50%, 0); }
  @media (max-width: 420px) {
    body { padding: 18px 12px 56px; }
    h1 { font-size: 19px; }
    .composer button { flex: 1 1 100%; }
  }
</style>
</head>
<body>
  <main class="app">
    <header>
      <div class="logo">◆</div>
      <div>
        <h1 id="title">${title}</h1>
        <div class="sub" id="date"></div>
      </div>
      <div class="counter" id="counter">0%</div>
    </header>

    <section class="composer">
      <input id="input" type="text" placeholder="添加一项，按回车确认…" autocomplete="off" maxlength="80">
      <select id="cat" aria-label="分类">
        <option value="工作">工作</option>
        <option value="生活">生活</option>
        <option value="学习">学习</option>
      </select>
      <button id="add" type="button">添加</button>
    </section>

    <div class="filters" id="tabs">
      <button class="tab active" data-filter="all" type="button">全部</button>
      <button class="tab" data-filter="active" type="button">进行中</button>
      <button class="tab" data-filter="done" type="button">已完成</button>
    </div>

    <ul id="list"></ul>
    <div class="empty" id="empty" hidden><strong>✦</strong>这里还很安静，先添加第一项吧</div>

    <footer>
      <span id="stats"></span>
      <button class="link-btn" id="clear" type="button">清除已完成</button>
    </footer>
  </main>
  <div class="toast" id="toast"></div>

<script>
(function () {
  var KEY = 'nucleus.mock.list.v1';
  var state = { items: [], filter: 'all' };
  function $(id) { return document.getElementById(id); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function seed() {
    var now = Date.now();
    return [
      { id: uid(), text: '把想法写成第一行清单', cat: '工作', done: false, at: now - 60000 },
      { id: uid(), text: '给每一项加上分类', cat: '学习', done: false, at: now - 30000 },
      { id: uid(), text: '刷新页面，数据依然在', cat: '生活', done: true, at: now }
    ];
  }
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var data = JSON.parse(raw);
        if (data && Array.isArray(data.items)) { state.items = data.items; return; }
      }
    } catch (e) {}
    state.items = seed();
    save();
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify({ items: state.items })); } catch (e) {}
  }
  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1600);
  }
  function visible() {
    return state.items.filter(function (it) {
      if (state.filter === 'active' && it.done) return false;
      if (state.filter === 'done' && !it.done) return false;
      return true;
    });
  }
  function render() {
    var list = $('list');
    list.innerHTML = '';
    var rows = visible();
    rows.forEach(function (it) {
      var li = document.createElement('li');
      if (it.done) li.className = 'done';
      var check = document.createElement('button');
      check.className = 'check';
      check.type = 'button';
      check.setAttribute('aria-label', it.done ? '标记为未完成' : '标记为已完成');
      check.textContent = it.done ? '✓' : '';
      check.addEventListener('click', function () { toggle(it.id); });
      var txt = document.createElement('span');
      txt.className = 'txt';
      txt.textContent = it.text;
      var cat = document.createElement('span');
      cat.className = 'cat';
      cat.textContent = it.cat || '其他';
      var del = document.createElement('button');
      del.className = 'del';
      del.type = 'button';
      del.title = '删除';
      del.setAttribute('aria-label', '删除');
      del.textContent = '×';
      del.addEventListener('click', function () { remove(it.id); });
      li.appendChild(check); li.appendChild(txt); li.appendChild(cat); li.appendChild(del);
      list.appendChild(li);
    });
    $('empty').hidden = rows.length > 0;
    var total = state.items.length;
    var done = state.items.filter(function (it) { return it.done; }).length;
    $('counter').textContent = total ? Math.round(done / total * 100) + '%' : '0%';
    $('stats').textContent = total ? '共 ' + total + ' 项 · 已完成 ' + done + ' · 剩余 ' + (total - done) : '暂无条目';
    $('clear').disabled = done === 0;
  }
  function add() {
    var input = $('input');
    var text = input.value.trim();
    if (!text) { input.focus(); toast('先写点内容吧'); return; }
    state.items.unshift({ id: uid(), text: text, cat: $('cat').value, done: false, at: Date.now() });
    input.value = '';
    save(); render(); toast('已添加');
  }
  function toggle(id) {
    state.items = state.items.map(function (it) { return it.id === id ? Object.assign({}, it, { done: !it.done }) : it; });
    save(); render();
  }
  function remove(id) {
    state.items = state.items.filter(function (it) { return it.id !== id; });
    save(); render(); toast('已删除');
  }
  $('add').addEventListener('click', add);
  $('input').addEventListener('keydown', function (e) { if (e.key === 'Enter') add(); });
  Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (btn) {
    btn.addEventListener('click', function () {
      state.filter = btn.getAttribute('data-filter');
      Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (b) { b.classList.toggle('active', b === btn); });
      render();
    });
  });
  $('clear').addEventListener('click', function () {
    state.items = state.items.filter(function (it) { return !it.done; });
    save(); render(); toast('已清除完成项');
  });
  $('date').textContent = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });
  load();
  render();
})();
</script>
</body>
</html>`;
}

function upsertBeforeBodyEnd(html: string, snippet: string): string {
  if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, `${snippet}\n</body>`);
  return html + '\n' + snippet;
}

/** Mock 模式的"迭代修改"：根据指令做可观察的确定性改动 */
export function applyMockEdit(html: string, instruction: string): string {
  let out = html;
  let injected = '';

  const wantDark = /暗色|深色|夜间|黑暗|dark/i.test(instruction);
  const wantBug = /bug|报错|崩溃|crash|error|错误/i.test(instruction);
  const editCount = (out.match(/id="mock-edit-style-/g) ?? []).length;

  if (wantDark) {
    if (!out.includes('id="mock-dark"')) {
      injected +=
        '\n<style id="mock-dark">:root{--bg:#0e1016;--card:#171a23;--text:#f1f3f8;--muted:#98a0b3;--border:#262b38;--shadow:none}</style>';
    }
  } else if (wantBug) {
    // 注入错误时不改视觉
  } else {
    const p = PALETTES[(hashString(instruction) + editCount + 1) % PALETTES.length];
    injected += `\n<style id="mock-edit-style-${editCount}">:root{--accent:${p.accent};--accent-soft:${p.accentSoft}}</style>`;
  }

  out = out.replace(/<!-- mock-notice-start -->[\s\S]*?<!-- mock-notice-end -->\n?/g, '');
  const noticeText = escapeHtml(instruction.replace(/\s+/g, ' ').slice(0, 42));
  injected += `\n<!-- mock-notice-start --><div style="position:fixed;left:50%;bottom:16px;transform:translateX(-50%);background:#111827;color:#fff;font:13px/1.4 -apple-system,'PingFang SC',sans-serif;padding:8px 14px;border-radius:999px;opacity:.92;z-index:9999;max-width:88vw;text-align:center;box-shadow:0 8px 24px rgba(0,0,0,.25)">已按指令更新（Mock）：${noticeText}</div><!-- mock-notice-end -->`;

  if (wantBug && !out.includes('id="mock-bug"')) {
    injected += `\n<script id="mock-bug">setTimeout(function () { throw new Error('MOCK_RUNTIME_BUG: 这是一个模拟的运行时错误'); }, 900);</script>`;
  }

  out = upsertBeforeBodyEnd(out, injected.trim());
  return out;
}

/** Mock 模式的"自愈"：移除注入的模拟错误脚本 */
export function applyMockHeal(html: string): { html: string; fixed: boolean } {
  const next = html.replace(/\n?<script id="mock-bug">[\s\S]*?<\/script>/g, '');
  return { html: next, fixed: next !== html };
}

// ─── 多文件工程（路线 2，可选升级）：与上述单 HTML 形态行为等价，但输出标准 React 工程 ───

function mockReactCss(p: Palette): string {
  return `:root {
  --bg: ${p.bg}; --card: ${p.card}; --text: ${p.text}; --muted: ${p.muted};
  --border: ${p.border}; --accent: ${p.accent}; --accent-soft: ${p.accentSoft};
  --radius: 18px; --shadow: 0 12px 32px -14px rgba(20, 20, 40, .22);
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  background: var(--bg); color: var(--text); min-height: 100vh;
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif;
  display: flex; justify-content: center; padding: 28px 16px 64px;
}
.app { width: 100%; max-width: 560px; }
header { display: flex; align-items: center; gap: 12px; margin-bottom: 20px; }
.logo {
  width: 46px; height: 46px; flex: none; border-radius: 15px; background: var(--accent); color: #fff;
  display: grid; place-items: center; font-size: 21px; box-shadow: var(--shadow);
}
h1 { font-size: 22px; margin: 0; letter-spacing: -.02em; }
.sub { color: var(--muted); font-size: 13px; margin-top: 3px; }
.counter {
  margin-left: auto; background: var(--accent-soft); color: var(--accent); font-weight: 700; font-size: 13px;
  padding: 6px 12px; border-radius: 999px; white-space: nowrap;
}
.composer {
  background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 10px;
  display: flex; gap: 8px; box-shadow: var(--shadow); flex-wrap: wrap;
}
.composer input[type="text"] {
  flex: 1 1 180px; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--text);
  font-size: 15px; padding: 8px 10px;
}
.composer select {
  border: 1px solid var(--border); background: var(--bg); color: var(--text); border-radius: 10px;
  padding: 0 10px; font-size: 13px; outline: 0;
}
.composer button {
  border: 0; background: var(--accent); color: #fff; border-radius: 12px; padding: 10px 18px;
  font-size: 14px; font-weight: 600; cursor: pointer; transition: transform .12s ease, opacity .12s ease;
}
.composer button:hover { opacity: .9; }
.composer button:active { transform: scale(.97); }
.filters { display: flex; gap: 8px; margin: 16px 0 12px; flex-wrap: wrap; align-items: center; }
.tab {
  border: 1px solid var(--border); background: transparent; color: var(--muted); border-radius: 999px;
  padding: 6px 14px; font-size: 13px; cursor: pointer; transition: all .15s ease;
}
.tab.active { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
li {
  display: flex; align-items: center; gap: 12px; background: var(--card); border: 1px solid var(--border);
  border-radius: 14px; padding: 12px 14px; animation: pop .18s ease both;
}
@keyframes pop { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
.check {
  width: 22px; height: 22px; flex: none; border-radius: 7px; border: 2px solid var(--border); background: transparent;
  cursor: pointer; display: grid; place-items: center; color: #fff; font-size: 13px; transition: all .15s ease;
}
li.done .check { background: var(--accent); border-color: var(--accent); }
.txt { flex: 1; min-width: 0; font-size: 15px; line-height: 1.4; word-break: break-word; }
li.done .txt { color: var(--muted); text-decoration: line-through; }
.cat { font-size: 11px; color: var(--accent); background: var(--accent-soft); border-radius: 999px; padding: 3px 9px; font-weight: 600; }
.del { border: 0; background: transparent; color: var(--muted); cursor: pointer; font-size: 16px; padding: 4px 6px; border-radius: 8px; }
.del:hover { color: #e5484d; background: rgba(229, 72, 77, .1); }
.empty { text-align: center; color: var(--muted); padding: 36px 12px; font-size: 14px; }
.empty strong { display: block; font-size: 28px; margin-bottom: 8px; }
footer { display: flex; align-items: center; justify-content: space-between; margin-top: 16px; color: var(--muted); font-size: 13px; }
.link-btn { border: 0; background: transparent; color: var(--accent); cursor: pointer; font-size: 13px; font-weight: 600; padding: 4px 6px; }
.link-btn:disabled { color: var(--muted); opacity: .5; cursor: not-allowed; }
.toast {
  position: fixed; left: 50%; bottom: 22px; transform: translate(-50%, 12px); background: #111827; color: #fff;
  padding: 9px 16px; border-radius: 999px; font-size: 13px; opacity: 0; pointer-events: none;
  transition: all .2s ease; max-width: 88vw;
}
.toast.show { opacity: .95; transform: translate(-50%, 0); }
@media (max-width: 420px) {
  body { padding: 18px 12px 56px; }
  h1 { font-size: 19px; }
  .composer button { flex: 1 1 100%; }
}`.trim();
}

function mockReactAppSource(title: string): string {
  const titleLit = JSON.stringify(title);
  return `import { useEffect, useRef, useState } from 'react';

type Filter = 'all' | 'active' | 'done';

interface Item {
  id: string;
  text: string;
  cat: string;
  done: boolean;
  at: number;
}

const KEY = 'nucleus.mock.list.v1';
const APP_TITLE = ${titleLit};

function uid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function seed(): Item[] {
  const now = Date.now();
  return [
    { id: uid(), text: '把想法写成第一行清单', cat: '工作', done: false, at: now - 60000 },
    { id: uid(), text: '给每一项加上分类', cat: '学习', done: false, at: now - 30000 },
    { id: uid(), text: '刷新页面，数据依然在', cat: '生活', done: true, at: now },
  ];
}

export default function App() {
  const [items, setItems] = useState<Item[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [toast, setToast] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const catRef = useRef<HTMLSelectElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    let loaded: Item[] = [];
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const data = JSON.parse(raw);
        if (data && Array.isArray(data.items)) loaded = data.items;
      }
    } catch { /* ignore */ }
    setItems(loaded.length > 0 ? loaded : seed());
  }, []);

  useEffect(() => {
    if (items.length === 0) return;
    try { localStorage.setItem(KEY, JSON.stringify({ items })); } catch { /* ignore */ }
  }, [items]);

  function note(msg: string) {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 1600);
  }

  const done = items.filter((it) => it.done).length;
  const rows = items.filter((it) => {
    if (filter === 'active') return !it.done;
    if (filter === 'done') return it.done;
    return true;
  });

  function add() {
    const input = inputRef.current;
    if (!input) return;
    const text = input.value.trim();
    if (!text) { input.focus(); note('先写点内容吧'); return; }
    const it: Item = { id: uid(), text, cat: catRef.current?.value ?? '工作', done: false, at: Date.now() };
    setItems((prev) => [it, ...prev]);
    input.value = '';
    note('已添加');
  }

  function toggle(id: string) {
    setItems((prev) => prev.map((x) => (x.id === id ? { ...x, done: !x.done } : x)));
  }

  function remove(id: string) {
    setItems((prev) => prev.filter((x) => x.id !== id));
    note('已删除');
  }

  function clearDone() {
    setItems((prev) => prev.filter((x) => !x.done));
    note('已清除完成项');
  }

  return (
    <main className="app">
      <header>
        <div className="logo">◆</div>
        <div>
          <h1 id="title">{APP_TITLE}</h1>
          <div className="sub" id="date">
            {new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}
          </div>
        </div>
        <div className="counter" id="counter">
          {items.length ? Math.round((done / items.length) * 100) + '%' : '0%'}
        </div>
      </header>

      <section className="composer">
        <input
          ref={inputRef}
          id="input"
          type="text"
          placeholder="添加一项，按回车确认…"
          autoComplete="off"
          maxLength={80}
          onKeyDown={(e) => { if (e.key === 'Enter') add(); }}
        />
        <select ref={catRef} id="cat" aria-label="分类">
          <option value="工作">工作</option>
          <option value="生活">生活</option>
          <option value="学习">学习</option>
        </select>
        <button id="add" type="button" onClick={add}>添加</button>
      </section>

      <div className="filters" id="tabs">
        {([['all', '全部'], ['active', '进行中'], ['done', '已完成']] as [Filter, string][]).map(([f, label]) => (
          <button key={f} type="button" className={filter === f ? 'tab active' : 'tab'} onClick={() => setFilter(f)}>
            {label}
          </button>
        ))}
      </div>

      <ul id="list">
        {rows.map((it) => (
          <li key={it.id} className={it.done ? 'done' : ''}>
            <button type="button" className="check" aria-label={it.done ? '标记为未完成' : '标记为已完成'} onClick={() => toggle(it.id)}>
              {it.done ? '✓' : ''}
            </button>
            <span className="txt">{it.text}</span>
            <span className="cat">{it.cat || '其他'}</span>
            <button type="button" className="del" title="删除" onClick={() => remove(it.id)}>×</button>
          </li>
        ))}
      </ul>
      <div className="empty" id="empty" style={{ display: rows.length ? 'none' : 'block' }}>
        <strong>✦</strong>这里还很安静，先添加第一项吧
      </div>

      <footer>
        <span id="stats">
          {items.length ? '共 ' + items.length + ' 项 · 已完成 ' + done + ' · 剩余 ' + (items.length - done) : '暂无条目'}
        </span>
        <button type="button" className="link-btn" id="clear" disabled={done === 0} onClick={clearDone}>清除已完成</button>
      </footer>

      <div className={toast ? 'toast show' : 'toast'} id="toast">{toast}</div>
    </main>
  );
}`;
}

/** Mock 模式的多文件兜底版本：与 buildMockApp 等价的标准 React 工程（index.html / src/main.tsx / src/App.tsx / src/index.css） */
export function buildMockProjectFiles(opts: { title: string; prompt: string }): Record<string, string> {
  const p = PALETTES[hashString(opts.prompt + opts.title) % PALETTES.length];
  const title = escapeHtml(opts.title);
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
    'src/App.tsx': mockReactAppSource(opts.title),
    'src/index.css': mockReactCss(p),
  };
}

/** Mock 模式的多文件"迭代修改"：等价于 applyMockEdit，但作用于文件集（改动写入 index.html，随构建保留） */
export function applyMockProjectEdit(files: Record<string, string>, instruction: string): Record<string, string> {
  const next: Record<string, string> = { ...files };
  const indexHtml = files['index.html'] ?? '';
  let out = indexHtml;
  let injected = '';

  const wantDark = /暗色|深色|夜间|黑暗|dark/i.test(instruction);
  const wantBug = /bug|报错|崩溃|crash|error|错误/i.test(instruction);
  const editCount = (out.match(/id="mock-edit-style-/g) ?? []).length;

  if (wantDark) {
    if (!out.includes('id="mock-dark"')) {
      injected +=
        '\n<style id="mock-dark">:root{--bg:#0e1016;--card:#171a23;--text:#f1f3f8;--muted:#98a0b3;--border:#262b38;--shadow:none}</style>';
    }
  } else if (wantBug) {
    // 注入错误时不改视觉
  } else {
    const p = PALETTES[(hashString(instruction) + editCount + 1) % PALETTES.length];
    injected += `\n<style id="mock-edit-style-${editCount}">:root{--accent:${p.accent};--accent-soft:${p.accentSoft}}</style>`;
  }

  out = out.replace(/<!-- mock-notice-start -->[\s\S]*?<!-- mock-notice-end -->\n?/g, '');
  const noticeText = escapeHtml(instruction.replace(/\s+/g, ' ').slice(0, 42));
  injected += `\n<!-- mock-notice-start --><div style="position:fixed;left:50%;bottom:16px;transform:translateX(-50%);background:#111827;color:#fff;font:13px/1.4 -apple-system,'PingFang SC',sans-serif;padding:8px 14px;border-radius:999px;opacity:.92;z-index:9999;max-width:88vw;text-align:center;box-shadow:0 8px 24px rgba(0,0,0,.25)">已按指令更新（Mock）：${noticeText}</div><!-- mock-notice-end -->`;

  if (wantBug && !out.includes('id="mock-bug"')) {
    injected += `\n<script id="mock-bug">setTimeout(function () { throw new Error('MOCK_RUNTIME_BUG: 这是一个模拟的运行时错误'); }, 900);</script>`;
  }

  out = upsertBeforeBodyEnd(out, injected.trim());
  next['index.html'] = out;
  return next;
}

/** Mock 模式的多文件"自愈"：等价于 applyMockHeal，移除 index.html 里的模拟错误脚本 */
export function applyMockProjectHeal(files: Record<string, string>): { files: Record<string, string>; fixed: boolean } {
  const next: Record<string, string> = { ...files };
  const indexHtml = files['index.html'] ?? '';
  const healed = indexHtml.replace(/\n?<script id="mock-bug">[\s\S]*?<\/script>/g, '');
  next['index.html'] = healed;
  return { files: next, fixed: healed !== indexHtml };
}
