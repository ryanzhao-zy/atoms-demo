import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSqliteStore, openSqlite } from '../store/sqlite.ts';
import type { Store } from '../store/types.ts';
import { createMockProvider } from '../llm/mock.ts';
import type { LLMProvider } from '../llm/types.ts';
import type { Deps } from '../agents/orchestrator.ts';
import { cancelRunInProcess, processNextJob } from './worker.ts';
import { streamRunEvents } from './stream.ts';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function setup(prompt = '做一个极简待办清单，支持分类') {
  const store: Store = createSqliteStore(openSqlite(':memory:'));
  const deps: Deps = { store, provider: createMockProvider({ chunkDelayMs: 0, chunkSize: 4000 }) };
  const project = await store.createProject({
    id: 'p1',
    slug: 'slug1',
    owner: 'o1',
    title: '未命名应用',
    initialPrompt: prompt,
    status: 'planning',
    activeRunId: 'run-1',
  });
  return { store, deps, project };
}

async function readStreamText(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  return out;
}

function parseDataFrames(text: string): Array<Record<string, unknown>> {
  const events: Array<Record<string, unknown>> = [];
  for (const frame of text.split('\n\n')) {
    for (const line of frame.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      try {
        events.push(JSON.parse(trimmed.slice(5).trim()) as Record<string, unknown>);
      } catch {
        /* ignore */
      }
    }
  }
  return events;
}

test('[infra:QUEUE-01] 任务执行：持久化事件序 + SSE 回放 / afterId 续传', async () => {
  const { store, deps, project } = await setup();
  const job = await store.enqueueJob({
    projectId: project.id,
    runId: 'run-1',
    kind: 'planning',
    payload: { prompt: project.initialPrompt, mode: 'review' },
  });
  const finished = await processNextJob(deps, { workerId: 'w-test' });
  assert.ok(finished && finished.id === job.id);
  assert.equal(finished.status, 'succeeded');
  assert.equal(finished.attempts, 1);

  const p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'awaiting_approval');
  assert.equal(p.activeRunId, null);
  assert.equal((await store.getLatestPlan('p1'))?.status, 'draft');

  const events = await store.listRunEvents({ projectId: 'p1' });
  assert.ok(events.length >= 5, '至少 stage/triage/plan_draft/done 等事件');
  assert.ok(events.every((e) => e.runId === 'run-1'));
  const payloads = events.map((e) => JSON.parse(e.payload) as Record<string, unknown>);
  assert.equal(payloads[payloads.length - 1]?.type, 'done');
  assert.equal(payloads[payloads.length - 1]?.status, 'awaiting_approval');
  assert.ok(payloads.some((e) => e.type === 'triage'));
  assert.ok(payloads.some((e) => e.type === 'plan_draft'));
  assert.equal(await store.getLatestRunEventId('p1'), events[events.length - 1].id);
  assert.equal(await store.getFirstRunEventId('p1', 'run-1'), events[0].id);

  // job 已终态：从 afterId=0 回放完整事件流并自动收流（帧带 id: + data:）
  const fullText = await readStreamText(
    streamRunEvents({ store, projectId: 'p1', runId: 'run-1', afterId: 0, jobId: job.id }),
  );
  assert.ok(fullText.includes(`id: ${events[0].id}`));
  assert.ok(fullText.includes(': connected'));
  const replayed = parseDataFrames(fullText);
  assert.equal(replayed.length, events.length);
  assert.equal(replayed[replayed.length - 1]?.type, 'done');

  // 续传：afterId = 第 1 条事件 id → 只回放后续事件
  const resumed = parseDataFrames(
    await readStreamText(streamRunEvents({ store, projectId: 'p1', runId: 'run-1', afterId: events[0].id })),
  );
  assert.equal(resumed.length, events.length - 1);
  assert.equal(resumed[0]?.type, payloads[1]?.type);
});

test('[infra:QUEUE-02] 入队后取消：worker 收口 error(CANCELLED) + 配额返还 + done 事件', async () => {
  const { store, deps, project } = await setup();
  assert.equal((await store.consumeQuota('o1', 1)).ok, true);
  const job = await store.enqueueJob({
    projectId: project.id,
    runId: 'run-1',
    kind: 'planning',
    payload: { prompt: project.initialPrompt, mode: 'review' },
  });
  assert.equal(await store.requestCancelJob('p1', 'run-1'), 1);

  const finished = await processNextJob(deps, { workerId: 'w-test' });
  assert.ok(finished && finished.id === job.id);
  assert.equal(finished.status, 'cancelled');
  assert.equal(finished.cancelRequested, true);
  const p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'error');
  assert.equal(p.activeRunId, null);
  const events = await store.listRunEvents({ projectId: 'p1' });
  const payloads = events.map((e) => JSON.parse(e.payload) as Record<string, unknown>);
  assert.ok(payloads.some((e) => e.type === 'error' && e.code === 'CANCELLED'));
  assert.equal(payloads[payloads.length - 1]?.type, 'done');
  assert.equal(payloads[payloads.length - 1]?.status, 'error');
  assert.equal((await store.consumeQuota('o1', 1)).ok, true, '取消后配额已返还');
});

test('[infra:QUEUE-03] 运行中取消：进程内 abort → cancelled + 配额返还', async () => {
  const { store, project } = await setup();
  const slowProvider: LLMProvider = {
    name: 'slow',
    async *streamChat(req) {
      await new Promise<void>((_resolve, reject) => {
        const abortErr = () => Object.assign(new Error('请求已取消'), { name: 'AbortError' });
        if (req.signal?.aborted) {
          reject(abortErr());
          return;
        }
        const timer = setTimeout(() => reject(new Error('TIMEOUT')), 5000);
        req.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(abortErr());
          },
          { once: true },
        );
      });
      yield { type: 'text', text: '' };
    },
  };
  const slowDeps: Deps = { store, provider: slowProvider };
  assert.equal((await store.consumeQuota('o1', 1)).ok, true);
  const job = await store.enqueueJob({
    projectId: project.id,
    runId: 'run-1',
    kind: 'planning',
    payload: { prompt: project.initialPrompt, mode: 'review' },
  });

  const task = processNextJob(slowDeps, { workerId: 'w-slow', heartbeatMs: 1000 });
  for (let i = 0; i < 100; i++) {
    if ((await store.getJob(job.id))?.status === 'running') break;
    await sleep(5);
  }
  await sleep(20);
  assert.equal(await store.requestCancelJob('p1', 'run-1'), 1);
  assert.equal(cancelRunInProcess('p1', 'run-1'), 1);

  const finished = await task;
  assert.ok(finished && finished.id === job.id);
  assert.equal(finished.status, 'cancelled');
  const p = (await store.getProject('p1'))!;
  assert.equal(p.status, 'error');
  const payloads = (await store.listRunEvents({ projectId: 'p1' })).map(
    (e) => JSON.parse(e.payload) as Record<string, unknown>,
  );
  assert.ok(payloads.some((e) => e.type === 'error' && e.code === 'CANCELLED'));
  assert.equal(payloads[payloads.length - 1]?.type, 'done');
  assert.equal((await store.consumeQuota('o1', 1)).ok, true, '取消后配额已返还');
});
