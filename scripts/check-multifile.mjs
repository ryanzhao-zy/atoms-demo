#!/usr/bin/env node
/**
 * 多文件 React 产物技术栈验收（v1.0，mock 多文件模式）：
 * 针对以 MOCK_PROJECT_FILES=1 启动的实例（否则生成的是单 HTML，本脚本直接失败）走完整主链路，
 * 校验路线 2 的核心承诺：build/edit/heal 均产生标准 React 多文件工程，而非单文件原生 HTML。
 *   node scripts/check-multifile.mjs
 * 覆盖：health → 充值 → 创建(review) → 批准构建 → probe(ok) → ready
 *       → 版本 files 契约（四件套 / createRoot / useState+JSX / CSS）
 *       → 构建产物单文档内联（无外部 URL）
 *       → 迭代注入 bug → probe(error) → 自愈 → 多文件形态保持且移除模拟错误
 *       → 发布 pinned + /p/:slug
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
    const m = fs.readFileSync('.env.local', 'utf8').match(/^ADMIN_TOKEN=(.*)$/m);
    if (m) return m[1].trim();
  } catch {
    /* ignore */
  }
  return '';
}

async function readSSE(res) {
  assert.equal(res.status, 200, `SSE 请求失败: HTTP ${res.status}`);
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

const REACT_FILES = ['index.html', 'src/App.tsx', 'src/index.css', 'src/main.tsx'].sort();

/** 通过版本 files 接口读取多文件产物 */
async function fetchVersionFiles(id) {
  const res = await (await fetch(`${BASE}/api/versions/${id}/files`)).json();
  assert.ok(res.files && typeof res.files === 'object', `version ${id}: files 接口应携带 files`);
  return res.files;
}

/** 断言一个 version DTO 是标准 React 多文件工程 */
function assertReactProject(files, label) {
  assert.ok(files && typeof files === 'object', `${label}: 应携带多文件 files`);
  const keys = Object.keys(files).sort();
  assert.deepEqual(keys, REACT_FILES, `${label}: 应为标准 React 四件套，实际 ${keys.join(', ')}`);
  const indexHtml = files['index.html'];
  const main = files['src/main.tsx'];
  const app = files['src/App.tsx'];
  const css = files['src/index.css'];
  assert.ok(indexHtml.includes('<script src="/src/main.tsx"></script>'), `${label}: index.html 应引用 src/main.tsx`);
  assert.ok(
    main.includes("from 'react-dom/client'") && main.includes('createRoot'),
    `${label}: main.tsx 应使用 createRoot`,
  );
  assert.ok(app.includes('useState') && /return\s*\(/.test(app), `${label}: App.tsx 应含 state 与 JSX`);
  assert.ok(css && css.length > 100, `${label}: index.css 应有实质样式`);
  assert.ok(!indexHtml.includes('http') && !main.includes('http') && !app.includes('http'), `${label}: 无外部 URL`);
}

async function main() {
  console.log(`\nMulti-file React artifact check (v1.0) against ${BASE}\n`);

  // 0. health
  const health = await (await fetch(`${BASE}/api/health/ready`)).json();
  assert.equal(health.ok, true);
  ok('GET /api/health/ready');

  // 1. 充值（mock 多文件模式也走计费准入）
  const summaryRes0 = await fetch(`${BASE}/api/billing/summary`);
  const cookie = (summaryRes0.headers.get('set-cookie') || '').split(';')[0];
  if ((await summaryRes0.json()).balance === 0) {
    const rc = await fetch(`${BASE}/api/billing/recharge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ code: adminToken(), packageId: 'starter' }),
    });
    assert.equal(rc.status, 200);
  }
  ok('充值就绪');

  // 2. 创建（review）→ plan_draft
  const prompt = '做一个个人待办清单，支持分类、筛选与本地持久化';
  const createRes = await fetch(`${BASE}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ prompt, mode: 'review' }),
  });
  const createEvents = await readSSE(createRes);
  const projectEv = createEvents.find((e) => e.type === 'project');
  const planEv = createEvents.find((e) => e.type === 'plan_draft');
  assert.ok(projectEv && planEv, '应有 project / plan_draft 事件');
  const pid = projectEv.project.id;
  const slug = projectEv.project.slug;
  ok('POST /projects：创建 + Planning');

  // 3. 批准构建 → verify(static) → probe_request
  const approveRes = await fetch(`${BASE}/api/projects/${pid}/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ action: 'approve' }),
  });
  const buildEvents = await readSSE(approveRes);
  assert.ok(buildEvents.some((e) => e.type === 'verify' && e.stage === 'static' && e.ok));
  const probeReq = buildEvents.find((e) => e.type === 'probe_request');
  assert.ok(probeReq && probeReq.versionId, '应有 probe_request');
  const v1 = probeReq.versionId;
  ok('POST /plan（approve）：verify(static ok) → probe_request');

  // 4. probe ok → ready
  await readSSE(
    await fetch(`${BASE}/api/projects/${pid}/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ versionId: v1, ok: true, issues: [] }),
    }),
  );
  const detail = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  assert.equal(detail.project.status, 'ready');
  ok('POST /probe（ok）→ ready');

  // 5. 版本 files 契约：build 产出必须是标准 React 工程
  const v1Full = detail.versions.find((v) => v.id === v1);
  assert.ok(v1Full && v1Full.kind === 'initial');
  assertReactProject(await fetchVersionFiles(v1), 'v1(build)');
  ok('v1(build)：标准 React 四件套，files 接口返回工程');

  // 6. 构建产物：单 HTML 内联，无外部 URL
  const raw = await (await fetch(`${BASE}/api/versions/${v1}/raw?bridge=0`)).text();
  assert.ok(raw.includes('<!doctype html>'), '构建产物应是单 HTML 文档');
  assert.ok(/<\/script>/.test(raw), '构建产物应内联打包脚本');
  const skeleton = raw.replace(/<script\b[\s\S]*?<\/script>/gi, '');
  assert.ok(!/<script\b[^>]*\bsrc\s*=\s*["']/.test(skeleton), '入口 script 应被替换为内联');
  assert.ok(!/(?:src|href)\s*=\s*["'](?:https?:)?\/\//.test(raw), '构建产物不含外部 URL');
  ok('构建产物：单 HTML 内联（React bundle），无外部资源');

  // 7. 迭代注入 bug → v2（edit）保持多文件且注入模拟错误
  const editRes = await fetch(`${BASE}/api/projects/${pid}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ content: '注入一个 bug 让页面报错' }),
  });
  const editEvents = await readSSE(editRes);
  const editProbe = editEvents.find((e) => e.type === 'probe_request');
  assert.ok(editProbe && editProbe.versionId, '迭代后应有 probe_request');
  const v2 = editProbe.versionId;
  const detailV2 = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  const v2Full = detailV2.versions.find((v) => v.id === v2);
  assert.ok(v2Full && v2Full.kind === 'edit' && v2Full.parentId === v1);
  const v2Files = await fetchVersionFiles(v2);
  assertReactProject(v2Files, 'v2(edit)');
  assert.ok(v2Files['index.html'].includes('id="mock-bug"'), 'v2 应在多文件 index.html 注入模拟错误');
  ok('POST /messages：edit 产出多文件 React 工程并注入模拟错误');

  // 8. probe(error) → heal → v3：多文件形态保持、移除模拟错误
  const healEvents = await readSSE(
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
  assert.ok(
    healEvents.some((e) => e.type === 'heal' && e.ok === true),
    '应触发自愈',
  );
  const healProbe = healEvents.find((e) => e.type === 'probe_request');
  assert.ok(healProbe && healProbe.versionId, '自愈后应再次要求探测');
  const v3 = healProbe.versionId;
  await readSSE(
    await fetch(`${BASE}/api/projects/${pid}/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ versionId: v3, ok: true, issues: [] }),
    }),
  );
  const detailV3 = await (await fetch(`${BASE}/api/projects/${pid}`)).json();
  const v3Full = detailV3.versions.find((v) => v.id === v3);
  assert.ok(v3Full && v3Full.kind === 'heal' && v3Full.parentId === v2);
  const v3Files = await fetchVersionFiles(v3);
  assertReactProject(v3Files, 'v3(heal)');
  const v3Index = v3Files['index.html'];
  assert.ok(!v3Index.includes('id="mock-bug"'), '自愈后多文件工程应移除模拟错误脚本');
  assert.equal(detailV3.project.status, 'ready');
  ok('probe(error) → heal → v3：多文件形态保持、模拟错误移除、ready');

  // 9. 发布 pinned + /p/:slug
  await fetch(`${BASE}/api/projects/${pid}/publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ mode: 'pinned', versionId: v3 }),
  });
  assert.equal((await fetch(`${BASE}/p/${slug}`)).status, 200);
  ok('发布 pinned + GET /p/:slug 200');

  console.log(`\n✅ Multi-file check passed: ${passed} checks (MOCK_PROJECT_FILES=1)\n`);
}

main().catch((err) => {
  console.error('\n❌ Multi-file check failed:', err?.message || err);
  process.exit(1);
});
