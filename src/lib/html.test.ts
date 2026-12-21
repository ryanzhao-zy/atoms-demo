import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractHtml, normalizeDocument, injectBridge, isUsableApp } from './html.ts';
import { BRIDGE_SCRIPT } from './bridge.ts';

const DOC = '<!doctype html>\n<html lang="zh-CN"><head><title>t</title></head><body><h1>hi</h1></body></html>';

test('extractHtml: 从 ```html 围栏中提取完整文档', () => {
  const raw = '好的，下面是代码：\n```html\n' + DOC + '\n```\n希望你喜欢';
  assert.equal(extractHtml(raw), DOC);
});

test('extractHtml: 围栏没有语言标记 / 只有 ``` 也能提取', () => {
  const raw = '```\n' + DOC + '\n```';
  assert.equal(extractHtml(raw), DOC);
});

test('extractHtml: 裸 HTML 文档（无围栏）也能提取', () => {
  const raw = '说明文字\n' + DOC + '\n尾巴';
  assert.equal(extractHtml(raw), DOC);
});

test('extractHtml: 多个围栏时优先取含 <html> 的那个', () => {
  const raw = '```css\nbody{color:red}\n```\n```html\n' + DOC + '\n```';
  assert.equal(extractHtml(raw), DOC);
});

test('extractHtml: 没有 HTML 时返回 null', () => {
  assert.equal(extractHtml('抱歉，我无法完成这个请求。'), null);
  assert.equal(extractHtml(''), null);
});

test('normalizeDocument: 片段自动补齐 doctype / html / head / charset / viewport', () => {
  const out = normalizeDocument('<h1>你好</h1>');
  assert.match(out, /^<!doctype html>/i);
  assert.match(out, /<html lang="zh-CN">/);
  assert.match(out, /<meta charset="utf-8">/);
  assert.match(out, /name="viewport"/);
  assert.match(out, /<body>\s*<h1>你好<\/h1>\s*<\/body>/);
  assert.equal(isUsableApp(out), true);
});

test('normalizeDocument: 已有 html 但缺 head / viewport 时补齐，且不重复', () => {
  const once = normalizeDocument('<html><body><p>x</p></body></html>');
  assert.match(once, /<head>/);
  assert.match(once, /name="viewport"/);
  assert.match(once, /charset="utf-8"/);
  const twice = normalizeDocument(once);
  assert.equal(twice.match(/name="viewport"/g)?.length, 1);
  assert.equal(twice.match(/charset=/gi)?.length, 1);
});

test('isUsableApp: 过短或缺少 body 的片段不算有效应用', () => {
  assert.equal(isUsableApp('<div>too short</div>'), false);
  assert.equal(isUsableApp(normalizeDocument('<h1>short</h1>')), true);
});

test('injectBridge: 注入到 <head> 之后，且脚本本身不含 </script> 终止符', () => {
  const html = normalizeDocument(DOC);
  const out = injectBridge(html, BRIDGE_SCRIPT);
  assert.match(out, /<head[^>]*>\s*<script data-atoms-bridge="1">/);
  assert.equal(out.match(/data-atoms-bridge/g)?.length, 1);
  assert.ok(!BRIDGE_SCRIPT.includes('</script>'));
  // 原文其他内容不受影响
  assert.ok(out.includes('<h1>hi</h1>'));
});
