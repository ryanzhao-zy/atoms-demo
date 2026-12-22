#!/usr/bin/env node
/**
 * 核心接口压测（验收流程用，默认只跑 mock 实例）：
 *   BASE_URL=http://localhost:3100 ADMIN_TOKEN=... node scripts/perf-api.mjs
 *   pnpm perf:api
 *
 * 场景：健康探针、raw 缓存、项目详情、事件续传回放、admin runs / analytics、
 *       debug meta / trace、probe 冲突写路径（预期 409）。
 * 先创建一条自己的 ready 项目作为测试数据，结束后默认删除（PERF_KEEP=1 保留）。
 * 真实模型实例需显式设置 ALLOW_LIVE_LOAD=1 才会运行，避免误消耗额度。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const SCALE = Math.max(0.2, Math.min(5, Number(process.env.PERF_SCALE) || 1));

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
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const events = [];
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
        if (t.startsWith('data:')) {
          try {
            events.push(JSON.parse(t.slice(5).trim()));
          } catch {
            /* ignore malformed frame */
          }
        }
      }
    }
  }
  return events;
}

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))] || 0;
const ms = (n) => `${n >= 100 ? Math.round(n) : n.toFixed(1)}ms`;

async function runScenario(spec) {
  const total = Math.max(1, Math.round(spec.total * SCALE));
  const concurrency = Math.max(1, Math.min(total, Math.round(spec.concurrency * Math.min(1, SCALE))));
  const hit = async (warm) => {
    const started = performance.now();
    let status = 0;
    let bodyText = '';
    let code = '';
    try {
      const init = { method: spec.method || 'GET', headers: { ...spec.headers } };
      if (spec.body !== undefined) {
        init.headers['content-type'] = 'application/json';
        init.body = JSON.stringify(spec.body);
      }
      if (spec.cookie) init.headers.cookie = spec.cookie;
      const res = await fetch(`${BASE}${spec.path}`, init);
      status = res.status;
      bodyText = spec.parseError ? await res.text() : await res.arrayBuffer().then(() => '');
      if (spec.parseError) {
        try {
          code = JSON.parse(bodyText)?.error?.code || '';
        } catch {
          /* ignore */
        }
      }
    } catch (err) {
      return { ok: false, status: 0, latency: performance.now() - started, error: err.message || String(err) };
    }
    const latency = performance.now() - started;
    const statusOk = spec.expectStatus ? status === spec.expectStatus : status >= 200 && status < 300;
    const codeOk = !spec.expectCode || code === spec.expectCode;
    if (!statusOk || !codeOk) {
      return {
        ok: false,
        status,
        latency,
        error: statusOk ? `error code=${code || '(empty)'}，期望 ${spec.expectCode}` : `HTTP ${status}`,
      };
    }
    return { ok: true, status, latency };
  };

  // 预热（冷启动 / 缓存填充不纳入统计）
  for (let i = 0; i < 2; i += 1) await hit(true);

  const latencies = [];
  const errors = [];
  let next = 0;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (;;) {
        const idx = next;
        next += 1;
        if (idx >= total) return;
        const r = await hit(false);
        if (r.ok) latencies.push(r.latency);
        else errors.push(r);
      }
    }),
  );
  const wallMs = performance.now() - started;
  latencies.sort((a, b) => a - b);
  const p50 = pct(latencies, 0.5);
  const p95 = pct(latencies, 0.95);
  const p99 = pct(latencies, 0.99);
  const ok = errors.length === 0 && p95 <= spec.budgetMs;
  const line = `${ok ? '✓' : '✗'} ${spec.name} · ${total} req / 并发 ${concurrency} · P50 ${ms(p50)} / P95 ${ms(p95)} / P99 ${ms(p99)} · ${errors.length} errors · ${Math.round(total / (wallMs / 1000))} req/s（预算 P95 ≤ ${spec.budgetMs}ms）`;
  console.log(`  ${line}`);
  if (errors.length > 0) {
    const sample = errors
      .slice(0, 3)
      .map((e) => `${e.status || 'ERR'} ${e.error}`)
      .join('; ');
    console.log(`    错误示例：${sample}`);
  }
  return {
    name: spec.name,
    total,
    concurrency,
    p50,
    p95,
    p99,
    errors: errors.length,
    rps: total / (wallMs / 1000),
    budgetMs: spec.budgetMs,
    ok,
  };
}

async function main() {
  const token = adminToken();
  assert.ok(token, '缺少 ADMIN_TOKEN（环境变量或 .env.local）');
  console.log(`\nAPI load test (核心接口压测) against ${BASE}\n`);
  const health = await (await fetch(`${BASE}/api/health/ready`)).json();
  assert.equal(health.ok, true, `健康检查失败：${JSON.stringify(health)}`);
  console.log(`    health: db=${health.db} llm=${health.llm?.mode}/${health.llm?.model} scale=${SCALE}`);
  const live = health.llm?.mode === 'live';
  if (live && process.env.ALLOW_LIVE_LOAD !== '1') {
    console.error('❌ 当前实例为 live 模型，拒绝执行核心接口压测（避免误消耗额度）；确需执行请设置 ALLOW_LIVE_LOAD=1');
    process.exit(1);
  }

  // ─── 测试数据：新 owner + 充值 + fast 项目走到 ready ───
  const summaryRes = await fetch(`${BASE}/api/billing/summary`);
  const cookie = (summaryRes.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie.startsWith('nucleus_owner='), '应下发 owner cookie');
  const recharge = await fetch(`${BASE}/api/billing/recharge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ code: token, packageId: 'starter' }),
  });
  assert.equal(recharge.status, 200, `充值失败：HTTP ${recharge.status} ${await recharge.text()}`);

  const createEvents = await readSSE(
    await fetch(`${BASE}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ prompt: '做一个极简待办清单，支持分类和筛选', mode: 'fast' }),
    }),
  );
  const project = createEvents.find((e) => e.type === 'project')?.project;
  const probeReq = createEvents.find((e) => e.type === 'probe_request');
  assert.ok(project?.id && probeReq?.versionId, 'fast 创建应到达 probe_request');
  const probeOk = await readSSE(
    await fetch(`${BASE}/api/projects/${project.id}/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ versionId: probeReq.versionId, ok: true, issues: [] }),
    }),
  );
  assert.ok(
    probeOk.some((e) => e.type === 'done' && e.status === 'ready'),
    'probe ok 后应 ready',
  );
  const detail = await (await fetch(`${BASE}/api/projects/${project.id}`, { headers: { cookie } })).json();
  const versionId = detail.project?.currentVersionId || probeReq.versionId;
  const adminRuns = await (
    await fetch(`${BASE}/api/admin/runs?limit=100`, { headers: { 'x-admin-token': token } })
  ).json();
  const runId = adminRuns.runs?.find((r) => r.projectId === project.id)?.runId;
  assert.ok(runId, '应能找到该项目的 runId 作为 traceId');
  console.log(
    `    fixture: project=${project.id.slice(0, 8)} version=${versionId.slice(0, 8)} run=${runId.slice(0, 8)}`,
  );

  // 预热 raw 缓存，确保压测命中缓存路径
  await fetch(`${BASE}/api/versions/${versionId}/raw?bridge=0`).then((r) => r.arrayBuffer());

  const adminHeaders = { 'x-admin-token': token };
  const scenarios = [
    { name: 'GET /api/health/ready', path: '/api/health/ready', total: 120, concurrency: 20, budgetMs: 150 },
    {
      name: 'GET /api/versions/:id/raw?bridge=0（缓存命中）',
      path: `/api/versions/${versionId}/raw?bridge=0`,
      total: 240,
      concurrency: 24,
      budgetMs: 200,
    },
    {
      name: 'GET /api/projects/:id',
      path: `/api/projects/${project.id}`,
      headers: { cookie },
      total: 120,
      concurrency: 20,
      budgetMs: 200,
    },
    {
      name: 'GET /api/projects/:id/events?after=0（回放）',
      path: `/api/projects/${project.id}/events?after=0`,
      headers: { cookie },
      total: 24,
      concurrency: 4,
      budgetMs: 500,
    },
    {
      name: 'GET /api/admin/runs?limit=100',
      path: '/api/admin/runs?limit=100',
      headers: adminHeaders,
      total: 60,
      concurrency: 10,
      budgetMs: 1000,
    },
    {
      name: 'GET /api/admin/analytics?days=7',
      path: '/api/admin/analytics?days=7',
      headers: adminHeaders,
      total: 60,
      concurrency: 10,
      budgetMs: 1000,
    },
    {
      name: 'GET /api/debug/meta',
      path: '/api/debug/meta',
      headers: adminHeaders,
      total: 60,
      concurrency: 10,
      budgetMs: 300,
    },
    {
      name: 'GET /api/debug/trace/:runId',
      path: `/api/debug/trace/${encodeURIComponent(runId)}`,
      headers: adminHeaders,
      total: 60,
      concurrency: 10,
      budgetMs: 500,
    },
    {
      name: 'POST /api/projects/:id/probe（错误 version → 409）',
      method: 'POST',
      path: `/api/projects/${project.id}/probe`,
      cookie,
      body: { versionId: 'invalid-version-for-load-test', ok: true, issues: [] },
      expectStatus: 409,
      expectCode: 'STATE_CONFLICT',
      parseError: true,
      total: 40,
      concurrency: 8,
      budgetMs: 200,
    },
  ];

  const results = [];
  for (const spec of scenarios) results.push(await runScenario(spec));

  if (process.env.PERF_KEEP !== '1') {
    await fetch(`${BASE}/api/projects/${project.id}`, { method: 'DELETE', headers: { cookie } }).catch(() => {});
  }

  const failed = results.filter((r) => !r.ok);
  const totalReq = results.reduce((sum, r) => sum + r.total, 0);
  console.log(
    `\n${failed.length === 0 ? '✅ API load test passed' : '❌ API load test failed'}: ${results.length - failed.length}/${results.length} scenarios, ${totalReq} requests`,
  );
  if (failed.length > 0) {
    for (const f of failed)
      console.log(`   - ${f.name}: P95 ${ms(f.p95)} / 预算 ${ms(f.budgetMs)} · errors ${f.errors}`);
    process.exit(1);
  }
  console.log(
    '  说明：mock 实例的基线门禁；更大负载 / live 延迟请按 docs/09-上线收尾与性能专项.md 在隔离环境执行并归档。\n',
  );
}

main().catch((err) => {
  console.error('\n❌ API load test error:', err?.message || err);
  process.exit(1);
});
