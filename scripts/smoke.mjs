#!/usr/bin/env node
/**
 * 端到端冒烟测试：对一个正在运行的实例（dev 或 prod）走完整用户路径。
 *   node scripts/smoke.mjs
 *   BASE_URL=http://127.0.0.1:3000 node scripts/smoke.mjs
 *
 * Mock 模式：校验所有确定性断言（含 mock 专属的暗色/注入 bug 指令）。
 * Live 模式（真实模型）：跳过 mock 专属断言与种子生成，仅验证真实 LLM 链路能跑通。
 */
import assert from 'node:assert/strict';

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
let passed = 0;

function ok(name) {
  passed += 1;
  console.log(`  ✓ ${name}`);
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

function summarize(events) {
  const counts = {};
  for (const e of events) counts[e.type] = (counts[e.type] || 0) + 1;
  return Object.entries(counts)
    .map(([k, v]) => `${k}×${v}`)
    .join(' ');
}

async function main() {
  console.log(`\nSmoke test against ${BASE}\n`);

  // 0. 健康检查（顺带识别存储类型与 LLM 模式）
  const healthRes = await fetch(`${BASE}/api/health`);
  assert.equal(healthRes.status, 200, '/api/health 应返回 200');
  const health = await healthRes.json();
  assert.equal(health.ok, true, `health.ok 应为 true: ${JSON.stringify(health)}`);
  assert.ok(health.db === 'sqlite' || health.db === 'postgres', 'db 类型');
  const live = health.llm?.mode === 'live';
  console.log(`    health: db=${health.db} llm=${health.llm?.mode}/${health.llm?.model} latency=${health.latencyMs}ms`);
  ok('GET /api/health 健康检查（含存储连通性）');

  // 1. 首页
  const home = await fetch(`${BASE}/`);
  assert.equal(home.status, 200);
  const homeHtml = await home.text();
  assert.ok(homeHtml.includes('Nucleus'), '首页应包含品牌名');
  ok('GET / 返回 200 且包含页面内容');

  // 2. 创建项目（SSE）
  const createRes = await fetch(`${BASE}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: '做一个极简待办清单，支持分类和筛选' }),
  });
  const cookie = (createRes.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie.startsWith('nucleus_owner='), '创建项目应下发匿名 owner cookie');
  const createEvents = await readSSE(createRes);
  console.log(`    events: ${summarize(createEvents)}`);
  const projectEv = createEvents.find((e) => e.type === 'project');
  const planEv = createEvents.find((e) => e.type === 'plan');
  const versionEv = createEvents.find((e) => e.type === 'version');
  const doneEv = createEvents.find((e) => e.type === 'done');
  assert.ok(projectEv, '应推送 project 事件');
  assert.ok(planEv, '应推送 plan 事件');
  assert.ok(versionEv, '应推送 version 事件');
  assert.ok(doneEv && doneEv.status === 'ready', 'done 事件状态应为 ready');
  assert.ok(!createEvents.some((e) => e.type === 'error'), '首次生成不应有 error 事件');
  assert.equal(versionEv.version.kind, 'initial');
  assert.equal(versionEv.version.number, 1);
  assert.ok(versionEv.version.html.includes('<!doctype html>'));
  assert.ok(createEvents.some((e) => e.type === 'delta' && e.agent === 'builder'), '应有 builder 的流式 delta');
  ok('POST /api/projects 流式生成：project → plan → delta → version → done');

  const pid = projectEv.project.id;
  const slug = projectEv.project.slug;
  const v1 = versionEv.version.id;

  // 3. 项目列表归属
  const listRes = await fetch(`${BASE}/api/projects`, { headers: { cookie } });
  const list = await listRes.json();
  assert.ok(list.mine.some((p) => p.id === pid), '我的项目应包含新建项目');
  assert.ok(Array.isArray(list.seeds));
  ok('GET /api/projects 按 owner cookie 返回“我的项目”');

  // 4. 项目详情
  const detail = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(detail.project.status, 'ready');
  assert.equal(detail.project.currentVersionId, v1);
  assert.equal(detail.versions.length, 1);
  assert.ok(detail.messages.length >= 2);
  ok('GET /api/projects/:id 返回持久化后的 project / messages / versions');

  // 5. 预览 HTML（注入 bridge / 干净源码）
  const rawRes = await fetch(`${BASE}/api/versions/${v1}/raw`);
  assert.equal(rawRes.status, 200);
  assert.ok((rawRes.headers.get('content-type') || '').includes('text/html'));
  const rawHtml = await rawRes.text();
  assert.ok(rawHtml.includes('data-atoms-bridge'), '默认应注入 bridge 脚本');
  const cleanHtml = await (await fetch(`${BASE}/api/versions/${v1}/raw?bridge=0`)).text();
  assert.ok(!cleanHtml.includes('data-atoms-bridge'), 'bridge=0 不应注入 bridge');
  assert.ok(cleanHtml.includes('localStorage'));
  ok('GET /api/versions/:id/raw 返回 HTML（bridge=1 注入 / bridge=0 干净源码）');

  // 6. 迭代修改 → v2
  const editPrompt = live ? '把主色调改成绿色，并在页面顶部加一句欢迎语' : '把主题换成暗色';
  const editRes = await fetch(`${BASE}/api/projects/${pid}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: editPrompt }),
  });
  const editEvents = await readSSE(editRes);
  console.log(`    events: ${summarize(editEvents)}`);
  const v2Ev = editEvents.find((e) => e.type === 'version');
  assert.ok(v2Ev, '迭代应产生 version 事件');
  assert.equal(v2Ev.version.kind, 'edit');
  assert.equal(v2Ev.version.number, 2);
  assert.notEqual(v2Ev.version.html, versionEv.version.html);
  if (!live) assert.match(v2Ev.version.html, /id="mock-dark"/, 'mock 模式暗色指令应生效');
  ok('POST /api/projects/:id/messages 迭代生成 v2');

  let versionCount = 2;
  let healedOk = false;

  if (!live) {
    // 7. 注入 bug → v3，再自愈 → v4（mock 专属：模拟运行时错误）
    const bugRes = await fetch(`${BASE}/api/projects/${pid}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '注入一个 bug 让页面报错' }),
    });
    const bugEvents = await readSSE(bugRes);
    const v3Ev = bugEvents.find((e) => e.type === 'version');
    assert.ok(v3Ev && v3Ev.version.html.includes('id="mock-bug"'), 'v3 应包含模拟错误脚本');
    versionCount = 3;
    ok('迭代注入运行时错误（v3）');

    const healRes = await fetch(`${BASE}/api/projects/${pid}/heal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'MOCK_RUNTIME_BUG: 这是一个模拟的运行时错误', stack: 'at <anonymous>:1:1' }),
    });
    const healEvents = await readSSE(healRes);
    const v4Ev = healEvents.find((e) => e.type === 'version');
    assert.ok(v4Ev, '自愈应产生 version 事件');
    assert.equal(v4Ev.version.kind, 'heal');
    assert.equal(v4Ev.version.number, 4);
    assert.ok(!v4Ev.version.html.includes('id="mock-bug"'), '修复后不应再包含错误脚本');
    versionCount = 4;
    healedOk = true;
    ok('POST /api/projects/:id/heal 自动修复为 v4');
  } else {
    // Live 模式：直接用一条典型运行时错误调用自愈接口（不断言模型一定修对，只断言链路）
    const healRes = await fetch(`${BASE}/api/projects/${pid}/heal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: "TypeError: Cannot read properties of null (reading 'addEventListener')", stack: '' }),
    });
    const healEvents = await readSSE(healRes);
    const healEv = healEvents.find((e) => e.type === 'version');
    const healErr = healEvents.find((e) => e.type === 'error');
    if (healEv) {
      assert.equal(healEv.version.kind, 'heal');
      assert.equal(healEv.version.number, 3);
      versionCount = 3;
      healedOk = true;
      console.log('    live heal: 生成 heal 版本 ✓');
    } else {
      console.log(`    live heal: 模型未产出有效修复（非阻塞）: ${healErr?.message ?? 'unknown'}`);
    }
    ok('POST /api/projects/:id/heal（live 链路调用）');
  }

  // 8. 同一版本重复自愈被熔断（自愈成功后当前版本 kind=heal，再次调用必被拦截）
  if (healedOk) {
    const healAgain = await readSSE(
      await fetch(`${BASE}/api/projects/${pid}/heal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'boom again' }),
      }),
    );
    assert.ok(healAgain.some((e) => e.type === 'error' && e.message.includes('已自动修复')));
    const detailAfterHeal = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
    assert.equal(detailAfterHeal.versions.length, versionCount, '重复自愈不应产生新版本');
    ok('同一版本重复自愈被熔断（不产生新版本）');
  }

  // 9. 回滚到 v1
  const rb = await fetch(`${BASE}/api/projects/${pid}/rollback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ versionId: v1 }),
  });
  assert.equal(rb.status, 200);
  const detailAfterRb = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(detailAfterRb.project.currentVersionId, v1);
  assert.equal(detailAfterRb.versions.length, versionCount, '回滚不应删除历史版本');
  ok('POST /api/projects/:id/rollback 回滚当前版本且保留历史');

  // 10. 页面路由
  const projectPage = await fetch(`${BASE}/project/${pid}`);
  assert.equal(projectPage.status, 200);
  const projectPageHtml = await projectPage.text();
  assert.ok(projectPageHtml.includes(planEv.plan.title) || projectPageHtml.includes('版本时间线'));
  const pubPage = await fetch(`${BASE}/p/${slug}`);
  assert.equal(pubPage.status, 200);
  ok('GET /project/:id 与 /p/:slug 返回 200');

  // 11. 参数校验
  const bad = await fetch(`${BASE}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: '' }),
  });
  assert.equal(bad.status, 400);
  const missing = await fetch(`${BASE}/api/projects/does-not-exist`);
  assert.equal(missing.status, 404);
  ok('参数校验：空 prompt → 400，未知项目 → 404');

  // 12. 种子项目（Gallery）
  const before = await (await fetch(`${BASE}/api/projects`)).json();
  if (!live && before.seeds.length === 0) {
    const seedEvents = await readSSE(
      await fetch(`${BASE}/api/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: '做一个极简记账本，记录每天的收支并按分类统计本月支出', seed: true }),
      }),
    );
    assert.ok(seedEvents.some((e) => e.type === 'version'), '种子项目应生成成功');
  }
  const after = await (await fetch(`${BASE}/api/projects`)).json();
  if (!live) assert.ok(after.seeds.length >= 1, 'Gallery 应有种子项目');
  ok('种子项目 / Gallery 接口可用');

  console.log(`\n✅ Smoke passed: ${passed} checks (${live ? 'live' : 'mock'} mode, db=${health.db})\n`);
}

main().catch((err) => {
  console.error('\n❌ Smoke failed:', err?.message || err);
  process.exit(1);
});
