import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapHttpError, parseCompletionJson } from './llm/openai.ts';

test('parseCompletionJson: 常规 delta 文本', () => {
  const chunk = parseCompletionJson(
    JSON.stringify({ choices: [{ index: 0, delta: { content: '你好' }, finish_reason: null }] }),
  );
  assert.equal(chunk.text, '你好');
  assert.equal(chunk.usage, undefined);
  assert.equal(chunk.error, undefined);
});

test('parseCompletionJson: 只带 reasoning_content 的块不产出文本', () => {
  const chunk = parseCompletionJson(
    JSON.stringify({ choices: [{ delta: { reasoning_content: '思考中…' } }] }),
  );
  assert.equal(chunk.text, undefined);
});

test('parseCompletionJson: 末尾 usage 块（choices 为空数组）', () => {
  const chunk = parseCompletionJson(
    JSON.stringify({ choices: [], usage: { prompt_tokens: 123, completion_tokens: 45 } }),
  );
  assert.deepEqual(chunk.usage, { promptTokens: 123, completionTokens: 45 });
  assert.equal(chunk.text, undefined);
});

test('parseCompletionJson: 兼容非流式 message.content', () => {
  const chunk = parseCompletionJson(JSON.stringify({ choices: [{ message: { content: '整段文本' } }] }));
  assert.equal(chunk.text, '整段文本');
});

test('parseCompletionJson: 错误对象与非法 JSON', () => {
  const err = parseCompletionJson(JSON.stringify({ error: { message: 'quota exceeded' } }));
  assert.equal(err.error, 'quota exceeded');
  assert.deepEqual(parseCompletionJson('not-json'), {});
  assert.deepEqual(parseCompletionJson('{}'), {});
});

test('mapHttpError: 常见状态码给出可读中文提示', () => {
  assert.match(mapHttpError(401, 'bad key').message, /鉴权失败/);
  assert.match(mapHttpError(404, 'model not found').message, /模型不存在/);
  assert.match(mapHttpError(429, 'rate limit').message, /限流或余额不足/);
  assert.match(mapHttpError(503, 'down').message, /暂时不可用/);
  assert.match(mapHttpError(400, 'bad param').message, /bad param/);
});
