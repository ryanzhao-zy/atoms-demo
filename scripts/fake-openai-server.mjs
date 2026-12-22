#!/usr/bin/env node
/**
 * 本地假 OpenAI 兼容服务：无真实 Key 时验证 live 代码路径（HTTP、SSE、usage、finish_reason、400 降级）。
 *   node scripts/fake-openai-server.mjs            # http://127.0.0.1:4010/v1
 *   FAKE_REJECT_EXTENDED=1 node scripts/fake-openai-server.mjs
 */
import http from 'node:http';

const PORT = Number(process.env.FAKE_OPENAI_PORT || 4010);
const REJECT_EXTENDED = process.env.FAKE_REJECT_EXTENDED === '1';

const BASE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>假模型清单</title>
<style>
  body { font-family: system-ui, sans-serif; background: #f5f5fb; color: #17171f; display: flex; justify-content: center; padding: 32px 16px; }
  main { width: 100%; max-width: 480px; }
  h1 { font-size: 22px; margin: 0 0 9px; }
  .sub { color: #555; font-size: 14px; margin-bottom: 14px; }
  .row { display: flex; gap: 8px; }
  input { flex: 1; padding: 10px; border: 1px solid #ddd; border-radius: 10px; }
  button { border: 0; border-radius: 10px; padding: 10px 16px; background: #6d5efc; color: #fff; cursor: pointer; }
  ul { list-style: none; padding: 0; margin-top: 16px; }
  li { background: #fff; border: 1px solid #e6e6f0; border-radius: 12px; padding: 10px 12px; margin-bottom: 8px; display: flex; justify-content: space-between; }
  .done { text-decoration: line-through; color: #999; }
</style>
</head>
<body>
<main>
  <h1>假模型清单</h1>
  <div class="sub">FAKE_OPENAI · 由 Nucleus 生成</div>
  <div class="row">
    <input id="input" placeholder="添加一项…">
    <button id="add" type="button">添加</button>
    <button id="clear" type="button">清除</button>
  </div>
  <ul id="list"></ul>
</main>
<script>
(function () {
  var KEY = 'fake-app-items';
  var items = [];
  try { items = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) {}
  function save() { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) {} }
  function render() {
    var list = document.getElementById('list');
    list.innerHTML = '';
    items.forEach(function (it, i) {
      var li = document.createElement('li');
      li.textContent = it.text;
      if (it.done) li.className = 'done';
      li.addEventListener('click', function () { items[i].done = !items[i].done; save(); render(); });
      list.appendChild(li);
    });
  }
  document.getElementById('add').addEventListener('click', function () {
    var input = document.getElementById('input');
    var text = input.value.trim();
    if (!text) return;
    items.push({ text: text, done: false });
    input.value = '';
    save(); render();
  });
  document.getElementById('clear').addEventListener('click', function () { items = []; save(); render(); });
  render();
})();
</script>
</body>
</html>`;

const TRIAGE = JSON.stringify({
  complexity: 'standard',
  roles: [
    { id: 'emma', reason: '把需求收敛为规格' },
    { id: 'alex', reason: '实现并交付应用' },
  ],
  skipped: [{ id: 'bob', reason: '需求不复杂' }],
  summary: 'Emma 规划、Alex 构建',
});

const PLAN = JSON.stringify({
  title: '假模型清单',
  summary: '一个用来验证 live 链路的极简清单应用。',
  features: ['添加条目', '点击标记完成', '清除全部', 'localStorage 持久化'],
  interactions: ['回车添加条目', '点击切换完成状态'],
});

const BLUEPRINT = JSON.stringify({
  pages: [{ name: '主页', purpose: '清单与输入' }],
  dataModel: [{ name: 'items', fields: ['text', 'done'] }],
  interactions: [{ name: '添加', behavior: '输入文本后点击添加' }],
  techNotes: ['localStorage 持久化'],
});

function completionFor(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n');
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  if (system.includes('团队负责人') || system.includes('分诊')) return TRIAGE;
  if (system.includes('产品经理') || system.includes('最小可行方案')) return PLAN;
  if (system.includes('架构师') || system.includes('架构蓝图')) return BLUEPRINT;
  if (lastUser.includes('用户的修改要求')) {
    return '```html\n' + BASE_HTML.replace('由 Nucleus 生成', '由 Nucleus 生成 · 已按修改要求更新') + '\n```';
  }
  return '```html\n' + BASE_HTML + '\n```';
}

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not found' } }));
    return;
  }
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', async () => {
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid json' } }));
      return;
    }
    if (REJECT_EXTENDED && (body.stream_options || body.thinking || body.enable_thinking !== undefined)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'unknown field: stream_options/thinking' } }));
      return;
    }
    if (!body.stream) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: completionFor(body) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 100 },
        }),
      );
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
    const out = completionFor(body);
    const promptChars = JSON.stringify(body.messages).length;
    const chunkSize = 180;
    const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    for (let i = 0; i < out.length; i += chunkSize) {
      const piece = out.slice(i, i + chunkSize);
      const last = i + chunkSize >= out.length;
      send({ choices: [{ index: 0, delta: { content: piece }, finish_reason: last ? 'stop' : null }] });
      await new Promise((r) => setTimeout(r, 4));
    }
    if (body.stream_options && body.stream_options.include_usage) {
      send({
        choices: [],
        usage: { prompt_tokens: Math.ceil(promptChars / 3), completion_tokens: Math.ceil(out.length / 2.5) },
      });
    }
    res.write('data: [DONE]\n\n');
    res.end();
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[fake-openai] ready on http://127.0.0.1:${PORT}/v1  rejectExtended=${REJECT_EXTENDED}`);
});
