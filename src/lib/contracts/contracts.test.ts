import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBlueprint, parsePlan, parseTriage, validatePlanInput } from './validate.ts';

test('parseTriage: 合法 JSON 通过并限制在可选角色内', () => {
  const t = parseTriage(
    JSON.stringify({
      complexity: 'complex',
      roles: [
        { id: 'emma', reason: '规划' },
        { id: 'bob', reason: '蓝图' },
        { id: 'alex', reason: '构建' },
        { id: 'hacker', reason: '不该存在' },
      ],
      skipped: [{ id: 'bob', reason: '重复' }],
      summary: '三人组',
    }),
  );
  assert.equal(t.complexity, 'complex');
  assert.deepEqual(
    t.roles.map((r) => r.id),
    ['emma', 'bob', 'alex'],
  );
  assert.equal(t.summary, '三人组');
});

test('parseTriage: 缺失或非法输出走兜底（默认 Emma + Alex）', () => {
  for (const raw of ['not json', '{}', '```json\n{"complexity":"weird"}\n```']) {
    const t = parseTriage(raw);
    assert.deepEqual(
      t.roles.map((r) => r.id),
      ['emma', 'alex'],
    );
  }
  assert.equal(parseTriage('garbage').complexity, 'simple');
  // 只有 bob 时也要补齐必备角色
  const t2 = parseTriage(JSON.stringify({ complexity: 'complex', roles: [{ id: 'bob', reason: 'x' }] }));
  assert.deepEqual(
    t2.roles.map((r) => r.id),
    ['emma', 'bob', 'alex'],
  );
});

test('parsePlan: 合法 JSON / 围栏 JSON / 非法兜底', () => {
  const ok = parsePlan(
    '```json\n{"title":"记账本","summary":"记录收支","features":["记一笔",2,"按月统计"],"interactions":["回车添加"]}\n```',
    '做一个记账本',
  );
  assert.equal(ok.title, '记账本');
  assert.deepEqual(ok.features, ['记一笔', '按月统计']);
  assert.deepEqual(ok.interactions, ['回车添加']);

  const bad = parsePlan('我不知道', '做一个记账本，可以记录收支');
  assert.equal(bad.title, '记账本');
  assert.deepEqual(bad.features, []);
  assert.deepEqual(bad.interactions, []);
});

test('parseBlueprint: 合法解析；空对象返回 null', () => {
  const bp = parseBlueprint(
    JSON.stringify({
      pages: [{ name: '主页', purpose: '列表' }],
      dataModel: [{ name: 'items', fields: ['id', 'text'] }],
      interactions: [{ name: '添加', behavior: '回车提交' }],
      techNotes: ['localStorage'],
    }),
  );
  assert.ok(bp);
  assert.equal(bp.pages[0].name, '主页');
  assert.deepEqual(bp.dataModel[0].fields, ['id', 'text']);
  assert.equal(parseBlueprint('{}'), null);
  assert.equal(parseBlueprint('oops'), null);
});

test('validatePlanInput: 用户编辑计划校验', () => {
  const ok = validatePlanInput({
    title: '新标题',
    summary: '新简介',
    features: ['a', ' ', 3, 'b'],
    interactions: ['x'],
  });
  assert.ok(ok);
  assert.equal(ok.title, '新标题');
  assert.deepEqual(ok.features, ['a', 'b']);
  assert.equal(validatePlanInput({}), null);
  assert.equal(validatePlanInput('nope'), null);
});
