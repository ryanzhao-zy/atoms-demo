import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSqliteStore, openSqlite } from './store/sqlite.ts';
import type { Store } from './store/types.ts';
import { createMockProvider } from './llm/mock.ts';
import { parsePlan, runEdit, runHeal, runInitialGeneration } from './pipeline.ts';
import type { PipelineDeps } from './pipeline.ts';
import type { SSEEvent } from './types.ts';

async function setup(): Promise<{ store: Store; projectId: string; deps: PipelineDeps }> {
  const store = createSqliteStore(openSqlite(':memory:'));
  const project = await store.createProject({
    id: 'p1',
    slug: 'slug1',
    owner: 'o1',
    title: '未命名应用',
    initialPrompt: '做一个极简待办清单，支持分类',
  });
  const deps: PipelineDeps = {
    store,
    provider: createMockProvider({ chunkDelayMs: 0, chunkSize: 4000 }),
    model: 'mock-1',
    plannerModel: 'mock-1',
  };
  return { store, projectId: project.id, deps };
}

const signal = () => new AbortController().signal;

test('parsePlan: 正常 JSON、带围栏 JSON、非法输出兜底', () => {
  const ok = parsePlan('```json\n{"title":"记账本","summary":"记录收支","features":["记一笔",2,"按月统计"]}\n```', '做一个记账本');
  assert.equal(ok.title, '记账本');
  assert.deepEqual(ok.features, ['记一笔', '按月统计']);

  const bad = parsePlan('我不知道你在说什么', '做一个记账本，可以记录收支');
  assert.equal(bad.title, '记账本');
  assert.deepEqual(bad.features, []);
});

test('初始生成（Mock）：事件顺序、产物持久化、项目状态', async () => {
  const { store, deps } = await setup();
  const project = (await store.getProject('p1'))!;
  const events: SSEEvent[] = [];
  await runInitialGeneration(deps, project, '做一个极简待办清单，支持分类', (e) => events.push(e), signal());

  const types = events.map((e) => e.type);
  assert.equal(types[0], 'stage');
  assert.ok(types.includes('plan'));
  assert.ok(types.includes('delta'));
  assert.ok(types.includes('version'));
  assert.equal(types[types.length - 1], 'done');
  assert.ok(!types.includes('error'), 'should not emit error: ' + JSON.stringify(events.filter((e) => e.type === 'error')));

  const versionEvent = events.find((e) => e.type === 'version');
  assert.ok(versionEvent && versionEvent.type === 'version');
  assert.equal(versionEvent.version.kind, 'initial');
  assert.equal(versionEvent.version.number, 1);
  assert.match(versionEvent.version.html, /^<!doctype html>/i);
  assert.match(versionEvent.version.html, /localStorage/);
  assert.ok(versionEvent.version.completionTokens > 0);
  assert.ok(versionEvent.version.durationMs >= 0);

  const planEvent = events.find((e) => e.type === 'plan');
  assert.ok(planEvent && planEvent.type === 'plan');
  assert.equal(planEvent.plan.title, '极简待办清单');

  const saved = await store.getProject('p1');
  assert.equal(saved?.status, 'ready');
  assert.equal(saved?.currentVersionId, versionEvent.version.id);
  assert.equal(saved?.title, planEvent.plan.title);
  assert.equal(saved?.versionCount, 1);

  const stored = await store.getVersion(versionEvent.version.id);
  assert.ok(stored && stored.html.length > 500);
  assert.deepEqual(
    (await store.listMessages('p1')).map((m) => m.kind),
    ['plan', 'result'],
  );
});

test('迭代修改 → 版本号递增、基于当前版本、旧版本保留', async () => {
  const { store, deps } = await setup();
  await runInitialGeneration(deps, (await store.getProject('p1'))!, '做一个极简待办清单', () => {}, signal());
  const afterInit = (await store.getProject('p1'))!;

  const events: SSEEvent[] = [];
  await runEdit(deps, afterInit, '把主题换成暗色', (e) => events.push(e), signal());

  const versionEvent = events.find((e) => e.type === 'version');
  assert.ok(versionEvent && versionEvent.type === 'version');
  assert.equal(versionEvent.version.kind, 'edit');
  assert.equal(versionEvent.version.number, 2);
  assert.equal(versionEvent.version.parentId, afterInit.currentVersionId);
  assert.match(versionEvent.version.html, /id="mock-dark"/);

  const versions = await store.listVersions('p1');
  assert.equal(versions.length, 2);
  assert.equal(versions[0].kind, 'initial');
  const current = (await store.getProject('p1'))!;
  assert.equal(current.currentVersionId, versionEvent.version.id);
  assert.equal(current.status, 'ready');
  assert.deepEqual(
    (await store.listMessages('p1')).map((m) => `${m.role}:${m.kind}`),
    ['assistant:plan', 'assistant:result', 'user:edit', 'assistant:result'],
  );
});

test('自愈闭环：注入 bug → 修复为 heal 版本 → 同一版本不再重复修复', async () => {
  const { store, deps } = await setup();
  await runInitialGeneration(deps, (await store.getProject('p1'))!, '做一个极简待办清单', () => {}, signal());

  // 先制造一个带运行时错误的版本
  await runEdit(deps, (await store.getProject('p1'))!, '注入一个 bug 让页面报错', () => {}, signal());
  const buggy = (await store.getProject('p1'))!;
  const buggyVersion = (await store.getVersion(buggy.currentVersionId!))!;
  assert.equal(buggyVersion.kind, 'edit');
  assert.match(buggyVersion.html, /id="mock-bug"/);

  // 自愈
  const healEvents: SSEEvent[] = [];
  await runHeal(deps, buggy, { message: 'MOCK_RUNTIME_BUG: 这是一个模拟的运行时错误' }, (e) => healEvents.push(e), signal());
  const healVersionEvent = healEvents.find((e) => e.type === 'version');
  assert.ok(healVersionEvent && healVersionEvent.type === 'version');
  assert.equal(healVersionEvent.version.kind, 'heal');
  assert.equal(healVersionEvent.version.parentId, buggyVersion.id);
  assert.ok(!healVersionEvent.version.html.includes('id="mock-bug"'));
  assert.equal((await store.getProject('p1'))?.currentVersionId, healVersionEvent.version.id);

  // 对同一版本再次触发：应被熔断，不产生新版本
  const countBefore = (await store.listVersions('p1')).length;
  const again: SSEEvent[] = [];
  await runHeal(deps, (await store.getProject('p1'))!, { message: 'boom' }, (e) => again.push(e), signal());
  assert.ok(again.some((e) => e.type === 'error' && e.message.includes('已自动修复')));
  assert.equal((await store.listVersions('p1')).length, countBefore);
  assert.equal((await store.getProject('p1'))?.status, 'ready', '熔断后项目状态应恢复为 ready');
});

test('取消信号：中止后项目状态回到 error 并上报错误事件', async () => {
  const { store, deps } = await setup();
  const slowDeps: PipelineDeps = {
    ...deps,
    provider: createMockProvider({ chunkDelayMs: 5, chunkSize: 100 }),
  };
  const project = (await store.getProject('p1'))!;
  const ctrl = new AbortController();
  const events: SSEEvent[] = [];
  await runInitialGeneration(
    slowDeps,
    project,
    '做一个极简待办清单',
    (e) => {
      events.push(e);
      if (e.type === 'stage' && e.agent === 'builder' && e.status === 'start') ctrl.abort();
    },
    ctrl.signal,
  );
  assert.ok(events.some((e) => e.type === 'error'));
  assert.equal((await store.getProject('p1'))?.status, 'error');
  assert.equal((await store.listVersions('p1')).length, 0);
});
