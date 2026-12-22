import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorCopy, formatRunError } from './copy.ts';
import { AGENT_META, agentMeta } from './agents.ts';

test('errorCopy / formatRunError: 已知错误码 → 人话；未知 → 原始 message 兜底', () => {
  const truncated = errorCopy('LLM_TRUNCATED');
  assert.equal(truncated.title, '这次没写完');
  assert.ok(truncated.hint.includes('重试'));
  assert.equal(
    formatRunError('LLM_TRUNCATED', 'raw server message'),
    '这次没写完：模型的输出被截断了。点「重试」再来一次，或者把需求描述得更聚焦一些。',
  );

  const expired = errorCopy('CONFIRM_EXPIRED');
  assert.ok(expired.hint.includes('重新规划'));

  const unknown = errorCopy('SOME_NEW_CODE', '服务端原始错误信息');
  assert.equal(unknown.title, '出了点小状况');
  assert.equal(unknown.hint, '服务端原始错误信息');
  assert.equal(formatRunError('SOME_NEW_CODE', '服务端原始错误信息'), '服务端原始错误信息');
  assert.equal(formatRunError(undefined, '   '), '出了点小状况，可以再试一次。');
  assert.equal(formatRunError(null, null), '出了点小状况，可以再试一次。');
});

test('Agent 人格元数据：6 个启用角色齐全且有思考 / 完成文案，未知 id 有兜底', () => {
  for (const id of ['mike', 'emma', 'bob', 'alex', 'editor', 'healer'] as const) {
    const meta = AGENT_META[id];
    assert.equal(meta.id, id);
    assert.ok(meta.name.length > 0);
    assert.ok(meta.role.length > 0);
    assert.match(meta.color, /^#[0-9a-f]{6}$/i);
    assert.ok(meta.thinking.length > 0);
    assert.ok(meta.done.length > 0);
  }
  assert.equal(agentMeta('alex').name, 'Alex');
  assert.equal(agentMeta('editor').role, '迭代修改');
  assert.equal(agentMeta('healer').name, 'Healer');
  assert.equal(agentMeta(null).name, 'Agent');
});
