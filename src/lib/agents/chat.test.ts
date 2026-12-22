import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChatContext,
  heuristicHomeIntent,
  heuristicIntent,
  parseHomeIntentDecision,
  parseIntentDecision,
} from './chat.ts';
import { buildMockChatReply, buildMockHomeChatReply, createMockProvider } from '../llm/mock.ts';
import { CHAT_SYSTEM, INTENT_SYSTEM } from '../llm/prompts.ts';
import type { MessageDTO, PlanDTO, ProjectDTO, VersionDTO } from '../types.ts';

test('heuristicIntent: 明确修改 → edit，提问 / 讨论 → chat', () => {
  assert.equal(heuristicIntent('把主题换成暗色并加上搜索框'), 'edit');
  assert.equal(heuristicIntent('注入一个 bug 让页面报错'), 'edit');
  assert.equal(heuristicIntent('加一个搜索框'), 'edit');
  assert.equal(heuristicIntent('取消这条修改测试'), 'edit');
  assert.equal(heuristicIntent('这个应用有哪些功能？'), 'chat');
  assert.equal(heuristicIntent('为什么用 localStorage？'), 'chat');
  assert.equal(heuristicIntent('介绍一下这个应用'), 'chat');
  assert.equal(heuristicIntent('当前版本是什么'), 'chat');
  assert.equal(heuristicIntent('你好'), 'chat');
  assert.equal(heuristicIntent('你能做什么？'), 'chat');
});

test('home intent: 首页问候 / 咨询 → chat，明确应用需求 → create', () => {
  assert.equal(heuristicHomeIntent('你好'), 'chat');
  assert.equal(heuristicHomeIntent('在吗？'), 'chat');
  assert.equal(heuristicHomeIntent('你能做什么？'), 'chat');
  assert.equal(heuristicHomeIntent('怎么用这个产品'), 'chat');
  assert.equal(heuristicHomeIntent('做一个极简待办清单'), 'create');
  assert.equal(heuristicHomeIntent('帮我生成一个番茄钟'), 'create');
  assert.equal(heuristicHomeIntent('个人财务看板'), 'create');
  assert.equal(parseHomeIntentDecision('{"intent":"chat"}', '记账本').intent, 'chat');
  assert.equal(parseHomeIntentDecision('{"intent":"create"}', '你好').intent, 'create');
  assert.equal(parseHomeIntentDecision('oops', '你好').intent, 'chat');
  assert.equal(parseHomeIntentDecision('oops', '做一个待办清单').intent, 'create');
});

test('parseIntentDecision: 解析 JSON / 围栏 / 非法输出回退启发式', () => {
  assert.deepEqual(parseIntentDecision('{"intent":"edit"}', '这个应用有哪些功能？'), {
    intent: 'edit',
    source: 'llm',
  });
  assert.deepEqual(parseIntentDecision('```json\n{"intent":"chat"}\n```', '把主题换成暗色'), {
    intent: 'chat',
    source: 'llm',
  });
  assert.deepEqual(parseIntentDecision('我觉得是 {"intent": "chat", "reason": "提问"}', '为什么？'), {
    intent: 'chat',
    source: 'llm',
  });
  assert.deepEqual(parseIntentDecision('not json', '把主题换成暗色'), { intent: 'edit', source: 'fallback' });
  assert.deepEqual(parseIntentDecision('{"intent":"unknown"}', '有哪些功能？'), {
    intent: 'chat',
    source: 'fallback',
  });
});

test('buildChatContext: 装配计划 / 当前版本 HTML / 最近对话，并控制 HTML 长度', () => {
  const project: ProjectDTO = {
    id: 'p1',
    slug: 'demo-slug',
    owner: 'o1',
    title: '极简待办清单',
    initialPrompt: '做一个极简待办清单',
    status: 'ready',
    currentVersionId: 'v1-id',
    activeRunId: null,
    publishMode: 'latest',
    publishedVersionId: null,
    isSeed: false,
    createdAt: 1,
    updatedAt: 2,
    versionCount: 2,
  };
  const plan: PlanDTO = {
    id: 'plan-1',
    projectId: 'p1',
    version: 1,
    status: 'approved',
    plan: {
      title: '极简待办清单',
      summary: '记录待办并统计完成度',
      features: ['新增与删除待办', '按状态筛选'],
      interactions: ['回车添加'],
    },
    editedByUser: false,
    createdAt: 1,
    approvedAt: 2,
    expiresAt: 0,
  };
  const version: VersionDTO = {
    id: 'v1-id',
    projectId: 'p1',
    number: 2,
    kind: 'edit',
    summary: '加上搜索框',
    model: 'mock-1',
    promptTokens: 1,
    completionTokens: 2,
    durationMs: 10,
    parentId: 'v0-id',
    createdAt: 10,
    html: `<html><body>${'x'.repeat(500)}</body></html>`,
  };
  const messages: MessageDTO[] = [
    {
      id: 'm1',
      projectId: 'p1',
      role: 'user',
      kind: 'prompt',
      content: '做一个极简待办清单',
      versionId: null,
      createdAt: 1,
    },
    {
      id: 'm2',
      projectId: 'p1',
      role: 'assistant',
      kind: 'chat',
      content: '它是一个待办应用',
      versionId: null,
      createdAt: 2,
    },
    { id: 'm3', projectId: 'p1', role: 'user', kind: 'edit', content: '加上搜索框', versionId: null, createdAt: 3 },
    {
      id: 'm4',
      projectId: 'p1',
      role: 'assistant',
      kind: 'result',
      content: '已更新为 v2',
      versionId: 'v1-id',
      createdAt: 4,
    },
  ];
  const ctx = buildChatContext({ project, plan, version, messages, question: '有哪些功能？', maxHtmlChars: 120 });
  assert.ok(ctx.includes('项目：极简待办清单'));
  assert.ok(ctx.includes('产品方案（v1 · approved）'));
  assert.ok(ctx.includes('- 新增与删除待办'));
  assert.ok(ctx.includes('当前版本：v2（edit）· 加上搜索框'));
  assert.ok(ctx.includes('后续代码已省略'));
  assert.ok(ctx.includes('最近对话：'));
  assert.ok(ctx.includes('用户：加上搜索框'));
  assert.ok(ctx.includes('Mike：已更新为 v2'));
  assert.ok(ctx.includes('用户的问题：有哪些功能？'));
});

test('mock provider: intent 路由与只读问答输出', async () => {
  const provider = createMockProvider({ chunkDelayMs: 0, chunkSize: 400 });
  const collect = async (purpose: 'intent' | 'chat' | 'home_intent' | 'home_chat', user: string) => {
    let text = '';
    for await (const chunk of provider.streamChat({
      purpose,
      model: 'mock-1',
      messages: [
        { role: 'system', content: purpose === 'intent' ? INTENT_SYSTEM : CHAT_SYSTEM },
        { role: 'user', content: user },
      ],
      maxOutputTokens: 256,
    })) {
      if (chunk.type === 'text') text += chunk.text;
    }
    return text;
  };
  const routedEdit = JSON.parse(await collect('intent', '把主题换成暗色'));
  assert.equal(routedEdit.intent, 'edit');
  const routedChat = JSON.parse(await collect('intent', '这个应用有哪些功能？'));
  assert.equal(routedChat.intent, 'chat');
  assert.equal(JSON.parse(await collect('home_intent', '你好')).intent, 'chat');
  assert.equal(JSON.parse(await collect('home_intent', '做一个极简记账本')).intent, 'create');
  const homeReply = await collect('home_chat', '你好');
  assert.ok(homeReply.includes('Mike'));
  assert.ok(buildMockHomeChatReply('你能做什么').includes('分诊'));

  const context = buildChatContext({
    project: {
      id: 'p1',
      slug: 's',
      owner: 'o1',
      title: '极简待办清单',
      initialPrompt: '做个待办',
      status: 'ready',
      currentVersionId: 'v1',
      activeRunId: null,
      publishMode: 'latest',
      publishedVersionId: null,
      isSeed: false,
      createdAt: 1,
      updatedAt: 2,
      versionCount: 1,
    },
    plan: {
      id: 'plan-1',
      projectId: 'p1',
      version: 1,
      status: 'approved',
      plan: { title: '极简待办清单', summary: 's', features: ['新增待办', '筛选'], interactions: [] },
      editedByUser: false,
      createdAt: 1,
      approvedAt: 2,
      expiresAt: 0,
    },
    version: {
      id: 'v1',
      projectId: 'p1',
      number: 1,
      kind: 'initial',
      summary: '初始生成',
      model: 'mock-1',
      promptTokens: 1,
      completionTokens: 2,
      durationMs: 10,
      parentId: null,
      createdAt: 3,
      html: '<html></html>',
    },
    messages: [],
    question: '有哪些功能？',
  });
  const reply = await collect('chat', context);
  assert.ok(reply.includes('极简待办清单'));
  assert.ok(buildMockChatReply('用户的问题：你好').includes('我是 Mike'));
  assert.ok(reply.includes('新增待办'));
  assert.equal(
    buildMockChatReply('用户的问题：为什么用 localStorage？'),
    buildMockChatReply('用户的问题：为什么用 localStorage？'),
  );
});
