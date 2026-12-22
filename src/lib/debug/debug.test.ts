import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEBUG_AGENT_KEYS,
  SAMPLE_PLAN,
  SAMPLE_HTML,
  assembleDebugContext,
  estimatePromptTokensFromChars,
  getDebugAgent,
  getDebugAgents,
  normalizeDebugPlan,
} from './assemble.ts';
import { analyzeDebugOutput } from './analyze.ts';
import { parseDebugInput } from './parse.ts';
import { PROMPT_VERSION } from '../contracts/policy.ts';
import {
  BOB_SYSTEM,
  BUILDER_SYSTEM,
  EDIT_SYSTEM,
  EMMA_SYSTEM,
  HEAL_SYSTEM,
  MIKE_SYSTEM,
  buildUserMessage,
} from '../llm/prompts.ts';

test('assembleDebugContext: 6 个角色均能装配 system + user，且与 prompts.ts 单一事实源一致', () => {
  const agents = getDebugAgents();
  assert.deepEqual(
    agents.map((a) => a.key),
    DEBUG_AGENT_KEYS,
  );
  for (const a of agents) {
    const ctx = assembleDebugContext({ agent: a.key, prompt: '做一个记账本' });
    assert.equal(ctx.promptVersion, PROMPT_VERSION);
    assert.equal(ctx.messages.length, 2);
    assert.equal(ctx.messages[0]?.role, 'system');
    assert.equal(ctx.messages[1]?.role, 'user');
    assert.equal(ctx.stats.totalChars, ctx.system.length + ctx.user.length);
    assert.equal(ctx.stats.estPromptTokens, estimatePromptTokensFromChars(ctx.stats.totalChars));
    assert.ok(ctx.user.length > 0);
  }
  assert.equal(assembleDebugContext({ agent: 'mike', prompt: 'x' }).system, MIKE_SYSTEM);
  assert.equal(assembleDebugContext({ agent: 'emma', prompt: 'x' }).system, EMMA_SYSTEM);
  assert.equal(assembleDebugContext({ agent: 'bob', prompt: 'x' }).system, BOB_SYSTEM);
  assert.equal(assembleDebugContext({ agent: 'alex', prompt: 'x' }).system, BUILDER_SYSTEM);
  assert.equal(assembleDebugContext({ agent: 'editor', prompt: 'x' }).system, EDIT_SYSTEM);
  assert.equal(assembleDebugContext({ agent: 'healer', prompt: 'x' }).system, HEAL_SYSTEM);
});

test('assembleDebugContext: alex 的 user message 与编排一致（buildUserMessage），空输入落示例兜底', () => {
  const prompt = '做一个番茄钟';
  const ctx = assembleDebugContext({ agent: 'alex', prompt, plan: SAMPLE_PLAN });
  assert.equal(ctx.user, buildUserMessage(prompt, SAMPLE_PLAN));
  assert.equal(ctx.modelRole, 'coder');
  assert.equal(ctx.purpose, 'build');
  // 空 prompt 走默认示例，不产出空上下文
  const empty = assembleDebugContext({ agent: 'emma', prompt: '   ' });
  assert.ok(empty.user.length > 10);
});

test('assembleDebugContext: bob 携带计划 JSON；editor / healer 使用 HTML 与指令 / 错误', () => {
  const bob = assembleDebugContext({ agent: 'bob', prompt: 'p', plan: SAMPLE_PLAN });
  assert.ok(bob.user.includes(JSON.stringify(SAMPLE_PLAN)));
  const editor = assembleDebugContext({ agent: 'editor', instruction: '改成深色' });
  assert.ok(editor.user.includes(SAMPLE_HTML));
  assert.ok(editor.user.includes('改成深色'));
  const healer = assembleDebugContext({ agent: 'healer', errorMessage: 'TypeError: x is not a function' });
  assert.ok(healer.user.includes('TypeError: x is not a function'));
  assert.ok(healer.user.includes(SAMPLE_HTML));
});

test('getDebugAgent / normalizeDebugPlan / parseDebugInput: 输入校验与计划归一化', () => {
  assert.equal(getDebugAgent('nope'), null);
  assert.equal(getDebugAgent('alex')?.needs.includes('plan'), true);

  const plan = normalizeDebugPlan({
    title: 'T',
    summary: 'S',
    features: ['a', 'b'],
    blueprint: { pages: [{ name: '主页', purpose: '列表' }], dataModel: [], interactions: [] },
  });
  assert.ok(plan && plan.title === 'T' && plan.blueprint?.pages[0]?.name === '主页');
  assert.equal(normalizeDebugPlan({ features: ['only'] }), null);

  const ok = parseDebugInput({ agent: 'alex', prompt: '做待办', plan: SAMPLE_PLAN });
  assert.equal(ok.ok, true);
  assert.equal(parseDebugInput({ agent: 'nope' }).ok, false);
  assert.equal(parseDebugInput({ agent: 'alex', plan: '{bad json' }).ok, false);
  assert.equal(parseDebugInput({ agent: 'mike', prompt: 'x'.repeat(5000) }).ok, false);
  const emptyPlan = parseDebugInput({ agent: 'alex', prompt: '做待办' });
  assert.equal(emptyPlan.ok, true);
});

test('analyzeDebugOutput: 按角色解析 + HTML 契约校验（合格 / 缺 HTML / 外链阻断）', () => {
  const triage = analyzeDebugOutput(
    'mike',
    '{"complexity":"complex","roles":[{"id":"emma","reason":"规划"},{"id":"bob","reason":"蓝图"},{"id":"alex","reason":"实现"}],"summary":"组队"}',
    'p',
  );
  assert.equal(triage?.kind, 'triage');
  assert.equal(triage?.kind === 'triage' && triage.parsed.complexity, 'complex');

  const plan = analyzeDebugOutput(
    'emma',
    '{"title":"记账本","summary":"记收支","features":["记一笔"]}',
    '做一个记账本',
  );
  assert.equal(plan?.kind, 'plan');
  assert.equal(plan?.kind === 'plan' && plan.parsed.title, '记账本');

  const bp = analyzeDebugOutput(
    'bob',
    '{"pages":[{"name":"主页","purpose":"列表"}],"dataModel":[],"interactions":[]}',
    'p',
  );
  assert.equal(bp?.kind, 'blueprint');
  assert.ok(bp?.kind === 'blueprint' && bp.parsed?.pages.length === 1);

  assert.equal(analyzeDebugOutput('alex', '抱歉，我无法完成', 'p')?.kind, 'html');
  const bad = analyzeDebugOutput('alex', '抱歉，我无法完成', 'p');
  assert.equal(bad?.kind === 'html' && bad.ok, false);

  const goodHtml = SAMPLE_HTML;
  const good = analyzeDebugOutput('alex', '```html\n' + goodHtml + '\n```', 'p');
  assert.equal(good?.kind === 'html' && good.extracted, true);
  assert.equal(good?.kind === 'html' && good.ok, true);
  assert.equal(analyzeDebugOutput('alex', '   ', 'p'), null);
});
