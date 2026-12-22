import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateHtmlStatic } from './verify.ts';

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

test('validateHtmlStatic: 自动补齐 viewport 不重复', () => {
  const bare = GOOD.replace('<meta name="viewport" content="width=device-width, initial-scale=1">', '');
  const r = validateHtmlStatic(bare);
  assert.equal(r.report.ok, true);
  assert.equal(r.html?.match(/name="viewport"/g)?.length, 1);
});
