import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLineDiff } from './diff.ts';
import { resolveComparePair } from './compare.ts';
import { deriveSuggestions } from './suggestions.ts';
import type { VersionMetaDTO } from '../types.ts';

test('computeLineDiff: 相同文本全部 same；纯新增 / 纯删除', () => {
  const same = computeLineDiff('a\nb\nc', 'a\nb\nc');
  assert.equal(same.added, 0);
  assert.equal(same.removed, 0);
  assert.equal(same.unchanged, 3);
  assert.equal(same.ops.length, 3);
  assert.ok(same.ops.every((op) => op.type === 'same'));
  assert.equal(same.ops[2]?.oldLine, 3);
  assert.equal(same.ops[2]?.newLine, 3);

  const added = computeLineDiff('a\nb', 'a\nb\nc\nd');
  assert.equal(added.added, 2);
  assert.equal(added.removed, 0);
  assert.equal(added.unchanged, 2);
  assert.deepEqual(
    added.ops.filter((op) => op.type === 'add').map((op) => op.text),
    ['c', 'd'],
  );
  const addOp = added.ops.find((op) => op.type === 'add');
  assert.equal(addOp?.oldLine, null);
  assert.equal(addOp?.newLine, 3);

  const removed = computeLineDiff('a\nb\nc', 'a\nc');
  assert.equal(removed.added, 0);
  assert.equal(removed.removed, 1);
  assert.equal(removed.ops.find((op) => op.type === 'del')?.text, 'b');
  assert.equal(removed.ops.find((op) => op.type === 'del')?.newLine, null);
});

test('computeLineDiff: 修改行标为 del + add，且统计正确', () => {
  const diff = computeLineDiff(
    '<!doctype html>\n<h1>旧标题</h1>\n<script>old()</script>',
    '<!doctype html>\n<h1>新标题</h1>\n<script>old()</script>',
  );
  assert.equal(diff.added, 1);
  assert.equal(diff.removed, 1);
  assert.equal(diff.unchanged, 2);
  assert.equal(diff.ops.filter((op) => op.type === 'del')[0]?.text, '<h1>旧标题</h1>');
  assert.equal(diff.ops.filter((op) => op.type === 'add')[0]?.text, '<h1>新标题</h1>');
});

test('computeLineDiff: 空文本与截断标记', () => {
  const fromEmpty = computeLineDiff('', 'a\nb');
  assert.equal(fromEmpty.added, 2);
  assert.equal(fromEmpty.removed, 1, '空串与单空行的边界：all-added 仍应覆盖新内容');

  const truncated = computeLineDiff('a\nb\nc\nd', 'w\nb\nc\nz', 2);
  assert.equal(truncated.truncated, true);
  assert.equal(truncated.ops.length, 2);
  assert.ok(truncated.added + truncated.removed > 0);
  assert.ok(truncated.added >= 2 && truncated.removed >= 2);
});

function v(id: string, number: number, parentId: string | null = null): VersionMetaDTO {
  return {
    id,
    projectId: 'p1',
    number,
    kind: number === 1 ? 'initial' : 'edit',
    summary: `v${number}`,
    model: 'mock',
    promptTokens: 0,
    completionTokens: 0,
    durationMs: 10,
    parentId,
    createdAt: number,
  };
}

test('resolveComparePair: 优先 parentId，其次按版本号取前一个，无前序返回 null', () => {
  const versions = [v('v1', 1), v('v2', 2, 'v1'), v('v3', 3)];
  assert.deepEqual(resolveComparePair(versions, null), null);
  assert.equal(resolveComparePair(versions, 'v1'), null);
  const pairV2 = resolveComparePair(versions, 'v2');
  assert.equal(pairV2?.from.id, 'v1');
  assert.equal(pairV2?.to.id, 'v2');
  // v3 无 parentId → 回退到 v2
  const pairV3 = resolveComparePair(versions, 'v3');
  assert.equal(pairV3?.from.id, 'v2');
  assert.equal(pairV3?.to.id, 'v3');
  // 乱序输入也按 version.number 取前一个
  const shuffled = [v('v3', 3), v('v1', 1), v('v2', 2, 'v1')];
  assert.equal(resolveComparePair(shuffled, 'v3')?.from.id, 'v2');
  assert.equal(resolveComparePair(versions, 'missing'), null);
});

test('deriveSuggestions: ready 且有前序版本才给「对比上一版本」；未就绪 / 已关闭返回空', () => {
  assert.deepEqual(deriveSuggestions({ ready: false, canCompare: true }), []);
  assert.deepEqual(deriveSuggestions({ ready: true, canCompare: true, dismissed: true }), []);
  const basic = deriveSuggestions({ ready: true, canCompare: false });
  assert.deepEqual(
    basic.map((s) => s.kind),
    ['fill', 'fill', 'fill', 'publish'],
  );
  const withCompare = deriveSuggestions({ ready: true, canCompare: true });
  assert.ok(withCompare.some((s) => s.kind === 'compare' && s.label === '对比上一版本'));
  assert.ok(withCompare.some((s) => s.kind === 'publish' && s.label === '发布应用'));
  assert.ok(withCompare.some((s) => s.label === '换成暗色主题'));
});
