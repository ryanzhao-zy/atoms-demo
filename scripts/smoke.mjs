#!/usr/bin/env node
/**
 * 端到端冒烟测试（v1.0）：对一个正在运行的实例（dev 或 prod，mock 或 live）走完整主链路。
 *   node scripts/smoke.mjs
 * 覆盖：health(live/ready) → 创建(review) → 幂等重放/冲突 → 计划编辑/批准(SSE) → probe(ok) → ready
 *       → 发布 pinned/latest → 迭代注入错误 → probe(error) → 自愈 → probe(ok) → 回滚
 *       → 权限(跨 owner 404 / admin 401/200 / 种子删除 404) → 入参校验 → 种子 Gallery
 *       → 幂等（重放 / 冲突 / 失败请求不占用幂等键）→ 取消 → error → /retry 失败重试 → ready
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
let passed = 0;
const ok = (name) => {
  passed += 1;
  console.log(`  ✓ ${name}`);
};

function adminToken() {
  if (process.env.ADMIN_TOKEN) return process.env.ADMIN_TOKEN;
  try {
    const env = fs.readFileSync('.env.local', 'utf8');
    const m = env.match(/^ADMIN_TOKEN=(.*)$/m);
    if (m) return m[1].trim();
  } catch {
    /* ignore */
  }
  return '';
}

async function readSSE(res) {
  assert.equal(res.status, 200, `SSE 请求失败: HTTP ${res.status}`);
  const ct = res.headers.get('content-type') || '';
  assert.ok(ct.includes('text/event-stream'), `content-type 应为 text/event-stream，实际: ${ct}`);
  const events = [];
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let sep;
    while ((sep = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, sep);
      buf = buf.slice(sep + 2);
      for (const line of frame.split('\n')) {
        const t = line.trim();
        if (t.startsWith('data:')) events.push(JSON.parse(t.slice(5).trim()));
      }
    }
  }
  return events;
}

const summarize = (events) => {
  const c = {};
  for (const e of events) c[e.type] = (c[e.type] || 0) + 1;
  return Object.entries(c)
    .map(([k, v]) => `${k}×${v}`)
    .join(' ');
};

async function main() {
  console.log(`\nSmoke test (v1.0) against ${BASE}\n`);

  // 1. health（live / ready / 兼容别名）
  const liveRes = await fetch(`${BASE}/api/health/live`);
  assert.equal(liveRes.status, 200);
  assert.equal((await liveRes.json()).ok, true);
  const healthRes = await fetch(`${BASE}/api/health/ready`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.ok(health.db === 'sqlite' || health.db === 'postgres');
  const live = health.llm?.mode === 'live';
  const alias = await (await fetch(`${BASE}/api/health`)).json();
  assert.equal(alias.ok, true);
  console.log(`    health: db=${health.db} llm=${health.llm?.mode}/${health.llm?.model}`);
  ok('GET /api/health/live + /ready + 别名');

  // 2. 首页
  const home = await fetch(`${BASE}/`);
  assert.equal(home.status, 200);
  assert.ok((await home.text()).includes('Nucleus'));
  ok('GET / 首页 200');

  // 2b. 商业化 Phase 1：余额 0 不允许使用 agent；ADMIN_TOKEN 作为充值码充值后放行
  const summaryRes0 = await fetch(`${BASE}/api/billing/summary`);
  const cookie = (summaryRes0.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie.startsWith('nucleus_owner='), '应下发 owner cookie');
  const summary0 = await summaryRes0.json();
  assert.equal(summary0.balance, 0, '新 owner 初始余额应为 0');
  assert.ok(Array.isArray(summary0.packages) && summary0.packages.length >= 1);
  const prompt = '做一个极简待办清单，支持分类和筛选';
  const noCreditRes = await fetch(`${BASE}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ prompt, mode: 'review' }),
  });
  assert.equal(noCreditRes.status, 402);
  assert.equal((await noCreditRes.json()).error.code, 'INSUFFICIENT_CREDITS');
  ok('计费准入：余额为 0 时 POST /projects → 402 INSUFFICIENT_CREDITS');

  const badRecharge = await fetch(`${BASE}/api/billing/recharge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ code: 'wrong-recharge-code', packageId: 'starter' }),
  });
  assert.equal(badRecharge.status, 401);
  assert.equal((await badRecharge.json()).error.code, 'UNAUTHENTICATED');
  const goodRecharge = await fetch(`${BASE}/api/billing/recharge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ code: adminToken(), packageId: 'starter' }),
  });
  assert.equal(goodRecharge.status, 200);
  const rechargeBody = await goodRecharge.json();
  assert.equal(rechargeBody.ok, true);
  assert.equal(rechargeBody.balance, rechargeBody.credited, '初始充值后余额 = 套餐积分');
  assert.ok(rechargeBody.balance >= 100);
  const summary1 = await (await fetch(`${BASE}/api/billing/summary`, { headers: { cookie } })).json();
  assert.equal(summary1.balance, rechargeBody.balance);
  assert.ok(summary1.ledger.some((e) => e.type === 'recharge' && e.refId.startsWith('recharge:')));
  ok('充值：错误充值码 401；ADMIN_TOKEN 校验通过 → 按套餐入账并记 recharge 流水');

  // 3. 创建（review）+ 幂等键
  const idemKey = `smoke-${Date.now()}`;
  const createRes = await fetch(`${BASE}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey, cookie },
    body: JSON.stringify({ prompt, mode: 'review' }),
  });
  assert.equal(createRes.status, 200);
  const createEvents = await readSSE(createRes);
  console.log(`    planning events: ${summarize(createEvents)}`);
  const projectEv = createEvents.find((e) => e.type === 'project');
  const triageEv = createEvents.find((e) => e.type === 'triage');
  const planEv = createEvents.find((e) => e.type === 'plan_draft');
  const doneEv = createEvents.find((e) => e.type === 'done');
  assert.ok(projectEv && triageEv && planEv, '应有 project / triage / plan_draft');
  assert.ok(planEv.planId && planEv.plan?.title, 'plan_draft 带 planId 与 plan');
  assert.equal(planEv.plan.title, '极简待办清单');
  assert.ok(doneEv && doneEv.status === 'awaiting_approval', 'done 状态应为 awaiting_approval');
  assert.ok(!createEvents.some((e) => e.type === 'error'));
  assert.ok(
    createEvents.every((e) => e.v === 1 && typeof e.ts === 'number'),
    '事件带封套 v/ts',
  );
  ok('POST /api/projects（review）：project → stage → triage → plan_draft → done(awaiting_approval)');

  const pid = projectEv.project.id;
  const slug = projectEv.project.slug;

  // 4. 幂等：同键同 body → 重放；同键不同 body → 409
  const replayRes = await fetch(`${BASE}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey, cookie },
    body: JSON.stringify({ prompt, mode: 'review' }),
  });
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.headers.get('idempotent-replayed'), '1');
  assert.equal((await replayRes.json()).projectId, pid);
  const conflictRes = await fetch(`${BASE}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey, cookie },
    body: JSON.stringify({ prompt: '另一个需求', mode: 'review' }),
  });
  assert.equal(conflictRes.status, 409);
  assert.equal((await conflictRes.json()).error.code, 'IDEMPOTENCY_CONFLICT');
  ok('Idempotency-Key：同键同 body 重放首次响应；同键不同 body → 409');

  // 5. 详情：awaiting_approval + plans + runs
  const detail1 = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(detail1.project.status, 'awaiting_approval');
  assert.equal(detail1.project.activeRunId, null);
  assert.equal(detail1.plans.length, 1);
  assert.equal(detail1.plans[0].status, 'draft');
  assert.equal(detail1.versions.length, 0);
  assert.ok(detail1.messages.some((m) => m.kind === 'prompt'));
  assert.ok(detail1.messages.every((m) => m.content !== 'undefined'));
  const runs1 = await (
    await fetch(`${BASE}/api/admin/runs?limit=50`, { headers: { 'x-admin-token': adminToken() } })
  ).json();
  const projRuns1 = runs1.runs.filter((r) => r.projectId === pid);
  assert.ok(
    projRuns1.some((r) => r.kind === 'triage'),
    '应有 triage run',
  );
  assert.ok(
    projRuns1.some((r) => r.kind === 'plan'),
    '应有 plan run',
  );
  assert.ok(
    projRuns1.every((r) => /^v\d+\.\d+\.\d+$/.test(r.promptVersion || '')),
    `runs 记录 prompt_version（实际 ${[...new Set(projRuns1.map((r) => r.promptVersion))].join(', ')}）`,
  );
  ok('GET /api/projects/:id：awaiting_approval / plans(draft) / runs(triage,plan)');

  // 5b. SSE 断线续传：GET /events?after=0 回放本轮持久化事件（带 id: 帧）
  const resumeRes = await fetch(`${BASE}/api/projects/${pid}/events?after=0`, {
    headers: { cookie, 'Last-Event-ID': '0' },
  });
  const resumeEvents = await readSSE(resumeRes);
  assert.ok(
    resumeEvents.some((e) => e.type === 'project'),
    '回放应包含 project 事件',
  );
  assert.ok(
    resumeEvents.some((e) => e.type === 'triage'),
    '回放应包含 triage 事件',
  );
  assert.ok(
    resumeEvents.some((e) => e.type === 'plan_draft'),
    '回放应包含 plan_draft 事件',
  );
  const resumeDone = resumeEvents[resumeEvents.length - 1];
  assert.equal(resumeDone?.type, 'done');
  assert.equal(resumeDone?.status, 'awaiting_approval');
  ok('SSE 断线续传：GET /api/projects/:id/events?after=0 回放本轮持久化事件');

  // 6. 审批门：非法 action / 跨 owner / 编辑并批准
  const badAction = await fetch(`${BASE}/api/projects/${pid}/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ action: 'nope' }),
  });
  assert.equal(badAction.status, 400);
  assert.equal((await badAction.json()).error.code, 'INVALID_ARGUMENT');
  const crossOwner = await fetch(`${BASE}/api/projects/${pid}/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'approve' }),
  });
  assert.equal(crossOwner.status, 404);
  assert.equal((await crossOwner.json()).error.code, 'NOT_FOUND');

  const editedPlan = { ...planEv.plan, title: '极简待办 Pro' };
  const planIdemKey = `plan-${Date.now()}`;
  const approveRes = await fetch(`${BASE}/api/projects/${pid}/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie, 'Idempotency-Key': planIdemKey },
    body: JSON.stringify({ action: 'edit', plan: editedPlan }),
  });
  const buildEvents = await readSSE(approveRes);
  console.log(`    build events: ${summarize(buildEvents)}`);
  const approvedEv = buildEvents.find((e) => e.type === 'plan_approved');
  assert.ok(approvedEv && approvedEv.edited === true && approvedEv.auto === false);
  assert.ok(buildEvents.some((e) => e.type === 'verify' && e.stage === 'static' && e.ok));
  const probeReq = buildEvents.find((e) => e.type === 'probe_request');
  assert.ok(probeReq && probeReq.versionId, '应有 probe_request');
  const doneBuild = buildEvents.find((e) => e.type === 'done');
  assert.ok(doneBuild && doneBuild.status === 'verifying');
  const v1 = probeReq.versionId;
  ok('POST /plan（edit）：plan_approved(edited) → delta → verify(static ok) → probe_request → done(verifying)');

  const planReplay = await fetch(`${BASE}/api/projects/${pid}/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie, 'Idempotency-Key': planIdemKey },
    body: JSON.stringify({ action: 'edit', plan: editedPlan }),
  });
  assert.equal(planReplay.status, 200);
  assert.equal(planReplay.headers.get('idempotent-replayed'), '1');
  assert.equal((await planReplay.json()).projectId, pid);
  ok('POST /plan Idempotency-Key：同键同 body 重放首次响应');

  // 7. 探测结果 ok → ready
  const detail2 = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(detail2.project.status, 'verifying');
  assert.equal(detail2.versions.length, 1);
  const wrongVer = await fetch(`${BASE}/api/projects/${pid}/probe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ versionId: 'nope', ok: true }),
  });
  assert.equal(wrongVer.status, 409);
  const probeOkRes = await fetch(`${BASE}/api/projects/${pid}/probe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ versionId: v1, ok: true, issues: [] }),
  });
  const probeOkEvents = await readSSE(probeOkRes);
  assert.ok(probeOkEvents.some((e) => e.type === 'verify' && e.stage === 'probe' && e.ok));
  const versionEv = probeOkEvents.find((e) => e.type === 'version');
  assert.ok(versionEv && versionEv.version.id === v1);
  const doneReady = probeOkEvents.find((e) => e.type === 'done');
  assert.ok(doneReady && doneReady.status === 'ready');
  const detail3 = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(detail3.project.status, 'ready');
  assert.equal(detail3.project.currentVersionId, v1);
  assert.equal(detail3.project.title, '极简待办 Pro');
  assert.equal(detail3.plans[0].status, 'edited');
  assert.equal(detail3.plans[0].editedByUser, true);
  assert.ok(versionEv.version.html.includes('<!doctype html>'));
  ok('POST /probe（ok）：verify(probe ok) → version → done(ready)，current 切换');

  // 8. 预览 raw（bridge=1 / bridge=0）与发布页
  const rawBridge = await (await fetch(`${BASE}/api/versions/${v1}/raw`)).text();
  assert.ok(rawBridge.includes('data-atoms-bridge'));
  const rawClean = await (await fetch(`${BASE}/api/versions/${v1}/raw?bridge=0`)).text();
  assert.ok(!rawClean.includes('data-atoms-bridge'));
  assert.equal((await fetch(`${BASE}/p/${slug}`)).status, 200);
  ok('GET raw（bridge=1/0）与发布页 /p/:slug 200');

  // 9. 发布模式：pinned / latest
  const pinRes = await fetch(`${BASE}/api/projects/${pid}/publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ mode: 'pinned', versionId: v1 }),
  });
  assert.equal(pinRes.status, 200);
  let d = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(d.project.publishMode, 'pinned');
  assert.equal(d.project.publishedVersionId, v1);
  ok('POST /publish（pinned）固定当前版本');

  // 10. 迭代：注入 bug → verifying → 探测报错 → 自愈 → 再探测 ok → ready
  const editRes = await fetch(`${BASE}/api/projects/${pid}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ content: '注入一个 bug 让页面报错' }),
  });
  const editEvents = await readSSE(editRes);
  console.log(`    edit events: ${summarize(editEvents)}`);
  const editProbe = editEvents.find((e) => e.type === 'probe_request');
  assert.ok(editProbe && editProbe.versionId);
  const v2 = editProbe.versionId;
  const detailV2 = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  const v2Full = detailV2.versions.find((v) => v.id === v2);
  assert.ok(v2Full && v2Full.kind === 'edit' && v2Full.parentId === v1);
  const v2Html = await (await fetch(`${BASE}/api/versions/${v2}/raw?bridge=0`)).text();
  assert.ok(v2Html.includes('id="mock-bug"'), 'mock 注入的运行时错误脚本应存在');
  ok('POST /messages：迭代生成 v2 → verifying + probe_request');

  const probeErrEvents = await readSSE(
    await fetch(`${BASE}/api/projects/${pid}/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({
        versionId: v2,
        ok: false,
        issues: [{ code: 'RUNTIME_ERROR', severity: 'blocker', message: 'MOCK_RUNTIME_BUG: 模拟运行时错误' }],
      }),
    }),
  );
  console.log(`    heal events: ${summarize(probeErrEvents)}`);
  assert.ok(probeErrEvents.some((e) => e.type === 'verify' && e.stage === 'probe' && !e.ok));
  assert.ok(probeErrEvents.some((e) => e.type === 'heal' && e.ok === true));
  const healProbe = probeErrEvents.find((e) => e.type === 'probe_request');
  assert.ok(healProbe && healProbe.versionId);
  const v3 = healProbe.versionId;
  const detailV3 = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(detailV3.project.status, 'verifying');
  const v3Full = detailV3.versions.find((v) => v.id === v3);
  assert.ok(v3Full && v3Full.kind === 'heal' && v3Full.parentId === v2);
  const v3Html = await (await fetch(`${BASE}/api/versions/${v3}/raw?bridge=0`)).text();
  assert.ok(!v3Html.includes('id="mock-bug"'));
  ok('POST /probe（runtime-error）：Healer 自愈生成 v3（heal，parent=v2，已移除错误）→ 再探测');

  const probeOk2 = await readSSE(
    await fetch(`${BASE}/api/projects/${pid}/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ versionId: v3, ok: true, issues: [] }),
    }),
  );
  assert.ok(probeOk2.some((e) => e.type === 'done' && e.status === 'ready'));
  d = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(d.project.status, 'ready');
  assert.equal(d.project.currentVersionId, v3);
  assert.equal(d.versions.length, 3);
  assert.equal(d.project.publishMode, 'pinned');
  assert.equal(d.project.publishedVersionId, v1, 'pinned 发布不受新版本影响');
  ok('再次 probe(ok) → ready，current=v3；pinned 发布仍指向 v1');

  // 11. 自愈熔断 / 手动 heal 预算
  const healGuard = await fetch(`${BASE}/api/projects/${pid}/heal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ message: 'boom' }),
  });
  assert.ok([409].includes(healGuard.status));
  ok('POST /heal：已达熔断（current 为 heal / 已有 heal 记录）→ 409');

  // 12. 回滚 + 发布切回 latest
  const rb = await fetch(`${BASE}/api/projects/${pid}/rollback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ versionId: v1 }),
  });
  assert.equal(rb.status, 200);
  d = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(d.project.currentVersionId, v1);
  assert.equal(d.versions.length, 3, '回滚不删除历史');
  const latestRes = await fetch(`${BASE}/api/projects/${pid}/publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ mode: 'latest' }),
  });
  assert.equal(latestRes.status, 200);
  d = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(d.project.publishMode, 'latest');
  assert.equal(d.project.publishedVersionId, null);
  ok('POST /rollback 回滚 + POST /publish（latest）');

  // 12b. 幂等：失败的请求（状态冲突）不占用幂等键，重试不会重放 200
  const failedIdemKey = `plan-fail-${Date.now()}`;
  const failBody = JSON.stringify({ action: 'approve' });
  const fail1 = await fetch(`${BASE}/api/projects/${pid}/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie, 'Idempotency-Key': failedIdemKey },
    body: failBody,
  });
  assert.equal(fail1.status, 409);
  assert.equal((await fail1.json()).error.code, 'STATE_CONFLICT');
  const fail2 = await fetch(`${BASE}/api/projects/${pid}/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie, 'Idempotency-Key': failedIdemKey },
    body: failBody,
  });
  assert.equal(fail2.status, 409, '失败请求不应占用幂等键（否则会重放 200）');
  assert.equal((await fail2.json()).error.code, 'STATE_CONFLICT');
  ok('Idempotency-Key：失败请求（409）不占用幂等键，重试仍为 409');

  // 12c. 手动修复（POST /heal）：ready → healing → 校验 → probe_request → probe ok → ready
  const manualHealRes = await fetch(`${BASE}/api/projects/${pid}/heal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ message: '手动触发的修复' }),
  });
  const manualHealEvents = await readSSE(manualHealRes);
  assert.ok(
    manualHealEvents.some((e) => e.type === 'heal' && e.ok === true),
    '手动修复应产生 heal(ok)',
  );
  const manualProbe = manualHealEvents.find((e) => e.type === 'probe_request');
  assert.ok(manualProbe && manualProbe.versionId, '手动修复后应要求再次探测');
  d = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(d.project.status, 'verifying');
  const manualProbeOk = await readSSE(
    await fetch(`${BASE}/api/projects/${pid}/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ versionId: manualProbe.versionId, ok: true, issues: [] }),
    }),
  );
  assert.ok(manualProbeOk.some((e) => e.type === 'done' && e.status === 'ready'));
  d = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(d.project.currentVersionId, manualProbe.versionId);
  assert.ok(Array.isArray(d.traces) && d.traces.length >= 4, '详情接口应返回按 runId 聚合的运行链路 traces');
  assert.ok(d.traces[0].runId && d.traces[0].calls >= 1, '每条链路应包含 runId 与调用次数');
  assert.ok(
    d.traces.some((t) => t.kinds.includes('heal')),
    '链路应包含 heal 动作',
  );
  assert.ok(d.traces[0].startedAt >= d.traces[1].startedAt, '链路应按开始时间倒序');
  ok('POST /heal（手动修复）：ready → healing → 校验 → probe_request → probe ok → ready');

  // 12d. 失败重试（POST /retry）：构建中取消 → error → 按已批准计划重试构建 → ready；非 error / 不存在守卫
  const recharge2 = await fetch(`${BASE}/api/billing/recharge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ code: adminToken(), packageId: 'standard' }),
  });
  assert.equal(recharge2.status, 200);
  const p2Events = await readSSE(
    await fetch(`${BASE}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({
        prompt: '请使用React生成一个可直接运行的2048小游戏，支持方向键移动、相同数字合并、分数统计和重新开始',
        mode: 'review',
      }),
    }),
  );
  const pid2 = p2Events.find((e) => e.type === 'project')?.project?.id;
  assert.ok(pid2, '应创建第二个项目');
  const approve2Res = await fetch(`${BASE}/api/projects/${pid2}/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ action: 'approve' }),
  });
  assert.equal(approve2Res.status, 200);
  {
    const reader = approve2Res.body.getReader();
    const decoder = new TextDecoder();
    let buf2 = '';
    let sawDelta = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf2 += decoder.decode(value, { stream: true });
      let sep2;
      while ((sep2 = buf2.indexOf('\n\n')) >= 0) {
        const frame = buf2.slice(0, sep2);
        buf2 = buf2.slice(sep2 + 2);
        for (const line of frame.split('\n')) {
          const t = line.trim();
          if (!t.startsWith('data:')) continue;
          const ev = JSON.parse(t.slice(5).trim());
          if (ev.type === 'delta' && !sawDelta) {
            sawDelta = true;
            const cancelRes = await fetch(`${BASE}/api/projects/${pid2}/cancel`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', cookie },
              body: '{}',
            });
            assert.equal(cancelRes.status, 200);
          }
        }
      }
    }
    assert.ok(sawDelta, '取消前应已进入构建流（收到 delta）');
  }
  const d2 = await (await fetch(`${BASE}/api/projects/${pid2}`)).json();
  assert.equal(d2.project.status, 'error', '构建被取消且无版本时应收敛为 error');
  assert.equal(d2.project.currentVersionId, null);
  const retryEvents = await readSSE(
    await fetch(`${BASE}/api/projects/${pid2}/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie, 'Idempotency-Key': `retry-${Date.now()}` },
      body: JSON.stringify({}),
    }),
  );
  assert.ok(
    retryEvents.some((e) => e.type === 'stage' && e.agent === 'alex' && e.status === 'start'),
    '重试应复用已批准计划重新走 Alex 构建',
  );
  const retryProbe = retryEvents.find((e) => e.type === 'probe_request');
  assert.ok(retryProbe?.versionId, '重试构建通过后应要求探测');
  assert.ok(retryEvents.some((e) => e.type === 'done' && e.status === 'verifying'));
  const retryProbeEvents = await readSSE(
    await fetch(`${BASE}/api/projects/${pid2}/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ versionId: retryProbe.versionId, ok: true, issues: [] }),
    }),
  );
  assert.ok(retryProbeEvents.some((e) => e.type === 'done' && e.status === 'ready'));
  const badRetry = await fetch(`${BASE}/api/projects/${pid2}/retry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: '{}',
  });
  assert.equal(badRetry.status, 409);
  assert.equal((await badRetry.json()).error.code, 'STATE_CONFLICT');
  const ghostRetry = await fetch(`${BASE}/api/projects/does-not-exist/retry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: '{}',
  });
  assert.equal(ghostRetry.status, 404);
  assert.equal((await ghostRetry.json()).error.code, 'NOT_FOUND');
  ok('POST /retry（失败重试）：取消→error→按计划重试→probe→ready；非 error 409 / 不存在 404');

  // 13. 管理接口与权限
  const noToken = await fetch(`${BASE}/api/admin/runs`);
  assert.equal(noToken.status, 401);
  assert.equal((await noToken.json()).error.code, 'UNAUTHENTICATED');
  const adminRes = await fetch(`${BASE}/api/admin/runs?limit=100`, { headers: { 'x-admin-token': adminToken() } });
  assert.equal(adminRes.status, 200);
  const admin = await adminRes.json();
  assert.ok(admin.summary.total >= 5);
  assert.ok(Array.isArray(admin.summary.errorTop));
  assert.ok(typeof admin.summary.p95Ms === 'number' && typeof admin.summary.p99Ms === 'number');
  const projectRuns = admin.runs.filter((r) => r.projectId === pid);
  assert.ok(projectRuns.some((r) => r.kind === 'probe'));
  assert.ok(projectRuns.some((r) => r.kind === 'validate'));
  assert.ok(projectRuns.some((r) => r.kind === 'heal'));
  ok('GET /api/admin/runs：无 token 401；有 token 返回 summary（P50/P95/P99/TTFT/成本）+ runs');

  // 13b. 消费 token 动作埋点：服务端在动作被接受时记一条 → 管理端只返回 5 类动作的 PV / UV
  const noAdminAnalytics = await fetch(`${BASE}/api/admin/analytics`);
  assert.equal(noAdminAnalytics.status, 401);
  assert.equal((await noAdminAnalytics.json()).error.code, 'UNAUTHENTICATED');
  const analyticsRes = await fetch(`${BASE}/api/admin/analytics?days=7`, {
    headers: { 'x-admin-token': adminToken() },
  });
  assert.equal(analyticsRes.status, 200);
  const report = await analyticsRes.json();
  assert.equal(report.days, 7);
  assert.ok(report.today >= report.sinceDay);
  assert.deepEqual(
    report.actions.map((a) => a.action),
    ['planning', 'build', 'replan', 'edit', 'heal'],
  );
  const byAction = Object.fromEntries(report.actions.map((a) => [a.action, a]));
  for (const action of ['planning', 'build', 'edit', 'heal']) {
    assert.ok(byAction[action].range.pv >= 1, `${action} 应被记录 PV`);
    assert.ok(byAction[action].range.uv >= 1, `${action} 应被记录 UV`);
    assert.ok(byAction[action].today.pv >= 1, `${action} 今日 PV 应 >= 1`);
    assert.ok(byAction[action].total.pv >= byAction[action].range.pv);
  }
  assert.ok(report.total.range.pv >= 4, '合计 PV 应覆盖 4 类已触发动作');
  assert.ok(report.total.range.uv >= 1);
  assert.ok(report.total.total.pv >= report.total.range.pv);
  ok('GET /api/admin/analytics：401 鉴权 / 仅统计 5 类消费 token 动作的 PV·UV（规划·构建·迭代·修复）');

  // 14. 入参校验 / 404 信封
  const bad = await fetch(`${BASE}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: '' }),
  });
  assert.equal(bad.status, 400);
  const badBody = await bad.json();
  assert.equal(badBody.error.code, 'INVALID_ARGUMENT');
  assert.equal(typeof badBody.error.retryable, 'boolean');
  assert.ok(badBody.error.traceId);
  const missing = await fetch(`${BASE}/api/projects/does-not-exist`);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, 'NOT_FOUND');
  ok('错误信封：400 INVALID_ARGUMENT / 404 NOT_FOUND（code + retryable + traceId）');

  // 15. 种子项目（Gallery）：fast 模式 + probe ok
  const listBefore = await (await fetch(`${BASE}/api/projects`, { headers: { cookie } })).json();
  assert.ok(listBefore.mine.some((p) => p.id === pid));
  assert.equal(listBefore.latestTraceIds?.[pid], d.traces[0].runId, '项目列表应返回最近一次运行 traceId');
  if (listBefore.seeds.length === 0) {
    const seedEvents = await readSSE(
      await fetch(`${BASE}/api/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: '做一个极简记账本，记录每天的收支并按分类统计本月支出',
          mode: 'fast',
          seed: true,
        }),
      }),
    );
    const sp = seedEvents.find((e) => e.type === 'project');
    const spProbe = seedEvents.find((e) => e.type === 'probe_request');
    assert.ok(sp && spProbe, '种子项目应到 verifying + probe_request');
    const seedProbeEvents = await readSSE(
      await fetch(`${BASE}/api/projects/${sp.project.id}/probe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId: spProbe.versionId, ok: true, issues: [] }),
      }),
    );
    assert.ok(seedProbeEvents.some((e) => e.type === 'done' && e.status === 'ready'));
  }
  const listAfter = await (await fetch(`${BASE}/api/projects`, { headers: { cookie } })).json();
  assert.ok(listAfter.seeds.length >= 1);
  ok('种子项目（fast 模式 → probe ok → ready）并出现在 Gallery');

  // 16. 授权：种子项目归 owner='seed'，普通访客不可删除（404 且项目保留）
  const seedId = listAfter.seeds[0].id;
  const delSeed = await fetch(`${BASE}/api/projects/${seedId}`, { method: 'DELETE', headers: { cookie } });
  assert.equal(delSeed.status, 404);
  assert.equal((await delSeed.json()).error.code, 'NOT_FOUND');
  assert.equal((await fetch(`${BASE}/api/projects/${seedId}`)).status, 200, '种子项目应仍存在');
  ok('DELETE /api/projects/:id：种子项目非 owner 不可删除（404，项目保留）');

  // 17. 我的项目列表管理：重命名（PATCH，owner / 长度校验 / 空白归一）与删除（DELETE，列表移除）
  const renamed = await fetch(`${BASE}/api/projects/${pid}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ title: '  我的   待办  ' }),
  });
  assert.equal(renamed.status, 200);
  const renamedBody = await renamed.json();
  assert.equal(renamedBody.project.title, '我的 待办');
  const patchSeed = await fetch(`${BASE}/api/projects/${seedId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ title: '越权改名' }),
  });
  assert.equal(patchSeed.status, 404);
  const patchTooLong = await fetch(`${BASE}/api/projects/${pid}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ title: 'x'.repeat(61) }),
  });
  assert.equal(patchTooLong.status, 400);
  assert.equal((await patchTooLong.json()).error.code, 'INVALID_ARGUMENT');
  const afterPatch = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(afterPatch.project.title, '我的 待办');
  const delMine = await fetch(`${BASE}/api/projects/${pid}`, { method: 'DELETE', headers: { cookie } });
  assert.equal(delMine.status, 200);
  assert.equal((await fetch(`${BASE}/api/projects/${pid}`)).status, 404);
  const listEnd = await (await fetch(`${BASE}/api/projects`, { headers: { cookie } })).json();
  assert.ok(!listEnd.mine.some((p) => p.id === pid));
  assert.ok(!listEnd.latestTraceIds?.[pid], '已删除项目不再返回 traceId');
  ok('项目重命名 PATCH（owner / 长度校验 / 空白归一）与 DELETE 删除（列表移除）');

  console.log(`\n✅ Smoke passed: ${passed} checks (${live ? 'live' : 'mock'} mode, db=${health.db})\n`);
}

main().catch((err) => {
  console.error('\n❌ Smoke failed:', err?.message || err);
  process.exit(1);
});
