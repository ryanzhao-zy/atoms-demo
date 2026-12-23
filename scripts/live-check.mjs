#!/usr/bin/env node
/**
 * 真实模型自检（v1.0 两段式：创建→计划→批准→构建→probe→ready）：
 *   node scripts/live-check.mjs            # 初始生成
 *   node scripts/live-check.mjs --edit     # 额外测一次迭代修改
 * 说明：本脚本不打开浏览器做真实运行时探测，probe 直接回报 ok=true（浏览器探测由 e2e 覆盖）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const args = process.argv.slice(2);
const argPromptIdx = args.indexOf('--prompt');
const PROMPT =
  argPromptIdx >= 0 && args[argPromptIdx + 1]
    ? args[argPromptIdx + 1]
    : '做一个极简待办清单，支持分类、状态筛选和进度统计';
const WITH_EDIT = args.includes('--edit');
const EDIT_PROMPT = '把主题色改成绿色，并在页面标题下方加一行副标题“由 Nucleus 生成”';
const SHOTS = path.join(process.cwd(), '.screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

async function readSSE(res, onEvent) {
  assert.equal(res.status, 200, `HTTP ${res.status}`);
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
        if (!t.startsWith('data:')) continue;
        const ev = JSON.parse(t.slice(5).trim());
        events.push(ev);
        onEvent?.(ev);
      }
    }
  }
  return events;
}

function inspectHtml(html) {
  return {
    bytes: Buffer.byteLength(html, 'utf8'),
    lines: html.split('\n').length,
    doctype: /^<!doctype html>/i.test(html),
    viewport: /name="viewport"/i.test(html),
    script: /<script[\s>]/i.test(html),
    localStorage: /localStorage/i.test(html),
    externalScript: /<script[^>]+src=/i.test(html),
    externalLink: /<link[^>]+href=["']https?:/i.test(html),
    todos: (html.match(/TODO|FIXME|占位/g) || []).length,
    buttons: (html.match(/<button/g) || []).length,
    inputs: (html.match(/<input|<select|<textarea/g) || []).length,
  };
}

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

/** 取版本的多文件工程源码（单 HTML 版本返回 null） */
async function fetchVersionFiles(versionId) {
  const res = await fetch(`${BASE}/api/versions/${versionId}/files`);
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  return data && data.files ? data.files : null;
}

/**
 * 产物结构判定：单 HTML 直接看文档；多文件工程（React 等）的控件 / localStorage / 外链
 * 只存在于源码 JSX/TS 里（交付文档是挂载点 + 内联 bundle），因此按源码判定，
 * 文档侧只检查骨架里是否残留 `<script src>`（bundle 内的字符串不算）。
 */
function inspectArtifact(html, files) {
  if (!files) return { ...inspectHtml(html), form: 'single' };
  const src = Object.values(files).join('\n');
  const skeleton = html.replace(/<script\b[\s\S]*?<\/script>/gi, '');
  return {
    bytes: Buffer.byteLength(html, 'utf8'),
    lines: html.split('\n').length,
    doctype: /^<!doctype html>/i.test(html),
    viewport: /name="viewport"/i.test(html),
    script: /<script[\s>]/i.test(html),
    localStorage: /localStorage/i.test(src),
    externalScript: /<script\b[^>]*\bsrc\s*=/i.test(skeleton) || /(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(src),
    externalLink: /<link[^>]+href=["']https?:/i.test(skeleton),
    todos: (src.match(/TODO|FIXME|占位/g) || []).length,
    buttons: (src.match(/<button\b/gi) || []).length,
    inputs: (src.match(/<(input|select|textarea)\b/gi) || []).length,
    form: 'project',
    files: Object.keys(files).sort(),
  };
}

const ac = () => AbortSignal.timeout(300_000);

async function probeOk(projectId, versionId, cookie) {
  const events = await readSSE(
    await fetch(`${BASE}/api/projects/${projectId}/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ versionId, ok: true, issues: [] }),
      signal: ac(),
    }),
  );
  return events;
}

async function main() {
  console.log(`\nLive check against ${BASE}`);
  const health = await (await fetch(`${BASE}/api/health/ready`)).json();
  console.log(`  health: db=${health.db} llm=${health.llm?.mode}/${health.llm?.model}`);
  if (health.llm?.mode !== 'live') {
    console.error(
      '  ✗ 当前是 Mock 模式：请先在 .env.local 配置 LLM_PROVIDER=openai / LLM_API_KEY / LLM_MODEL 并重启服务',
    );
    process.exit(2);
  }

  // ── 计费准入：先拿 owner cookie 并充演示积分（余额 0 会被 402 拦住）───────
  const warm = await fetch(`${BASE}/api/billing/summary`);
  const cookie = (warm.headers.get('set-cookie') || '').split(';')[0];
  const summary = await (await fetch(`${BASE}/api/billing/summary`, { headers: { cookie } })).json();
  if (!summary.balance) {
    const rc = await fetch(`${BASE}/api/billing/recharge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ code: adminToken(), packageId: 'starter' }),
    });
    if (!rc.ok) {
      console.error(`  ✗ 充值失败 HTTP ${rc.status}：请确认实例的 ADMIN_TOKEN（充值码）与 .env.local 一致`);
      process.exit(2);
    }
    const rj = await rc.json();
    console.log(`  [计费] 已充演示积分 ${rj.credited}，余额 ${rj.balance}`);
  } else {
    console.log(`  [计费] 余额 ${summary.balance}`);
  }

  // ── 请求 1：规划 ─────────────────────────────────────────────────────────
  const t0 = Date.now();
  const createRes = await fetch(`${BASE}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie, 'Idempotency-Key': `live-${Date.now()}` },
    body: JSON.stringify({ prompt: PROMPT, mode: 'review' }),
    signal: ac(),
  });
  const createEvents = await readSSE(createRes);
  const planMs = Date.now() - t0;
  const projectEv = createEvents.find((e) => e.type === 'project');
  const triageEv = createEvents.find((e) => e.type === 'triage');
  const planEv = createEvents.find((e) => e.type === 'plan_draft');
  const err1 = createEvents.find((e) => e.type === 'error');
  if (!projectEv || !planEv) {
    console.error(`  ✗ 规划失败: ${err1?.message ?? 'no plan_draft'}`);
    process.exit(1);
  }
  const pid = projectEv.project.id;
  console.log(`\n  [规划] "${planEv.plan.title}"  (${(planMs / 1000).toFixed(1)}s)`);
  console.log(`    triage: ${JSON.stringify(triageEv)}`);
  console.log(`    plan: ${JSON.stringify(planEv.plan)}`);

  // ── 请求 2：批准 → 构建 ──────────────────────────────────────────────────
  const t1 = Date.now();
  let firstDeltaAt = 0;
  const buildEvents = await readSSE(
    await fetch(`${BASE}/api/projects/${pid}/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie, 'Idempotency-Key': `live-plan-${Date.now()}` },
      body: JSON.stringify({ action: 'approve' }),
      signal: ac(),
    }),
    (ev) => {
      if (ev.type === 'delta' && !firstDeltaAt) firstDeltaAt = Date.now() - t1;
    },
  );
  const buildMs = Date.now() - t1;
  const probeReq = buildEvents.find((e) => e.type === 'probe_request');
  const err2 = buildEvents.find((e) => e.type === 'error');
  if (!probeReq) {
    console.error(`  ✗ 构建失败: ${err2?.message ?? 'no probe_request'}`);
    process.exit(1);
  }
  console.log(
    `\n  [构建] firstDelta@${firstDeltaAt}ms  total=${(buildMs / 1000).toFixed(1)}s  → probe_request v=${probeReq.versionId.slice(0, 8)}…`,
  );

  // ── 请求 3：probe ok → ready ────────────────────────────────────────────
  const probeEvents = await probeOk(pid, probeReq.versionId, cookie);
  const versionEv = probeEvents.find((e) => e.type === 'version');
  const doneEv = probeEvents.find((e) => e.type === 'done');
  if (!versionEv || !doneEv || doneEv.status !== 'ready') {
    console.error(`  ✗ probe 收口失败: ${JSON.stringify(probeEvents.filter((e) => e.type === 'error'))}`);
    process.exit(1);
  }
  const html = versionEv.version.html;
  const files1 = await fetchVersionFiles(versionEv.version.id);
  const q = inspectArtifact(html, files1);
  console.log(
    `    version: v${versionEv.version.number} kind=${versionEv.version.kind} tokens=${versionEv.version.promptTokens}+${versionEv.version.completionTokens} model=${versionEv.version.model}`,
  );
  console.log(`    form=${q.form}${q.files ? ` files=${q.files.join(', ')}` : ''}`);
  console.log(`    html: ${q.bytes} bytes / ${q.lines} lines  ${JSON.stringify(q)}`);
  fs.writeFileSync(path.join(SHOTS, 'live-v1.html'), html);
  assert.equal(q.doctype, true, '应有 doctype');
  assert.equal(q.script, true, '应含 <script>');
  assert.equal(q.localStorage, true, '应使用 localStorage');
  assert.equal(q.externalScript, false, '不应引用外部脚本');
  assert.equal(q.externalLink, false, '不应引用外部样式');
  assert.ok(q.buttons >= 2, `应有真实可交互按钮（实际 ${q.buttons} 个）`);
  assert.equal(q.todos, 0, '不应含 TODO/占位');
  console.log(`  ✓ 初始生成通过 → /project/${pid}  (sample: .screenshots/live-v1.html)`);

  // ── 迭代（可选）──────────────────────────────────────────────────────────
  if (WITH_EDIT) {
    const t2 = Date.now();
    const editEvents = await readSSE(
      await fetch(`${BASE}/api/projects/${pid}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ content: EDIT_PROMPT }),
        signal: ac(),
      }),
    );
    const editProbe = editEvents.find((e) => e.type === 'probe_request');
    const editErr = editEvents.find((e) => e.type === 'error');
    if (!editProbe) {
      console.error(`  ✗ 迭代修改失败: ${editErr?.message ?? 'no probe_request'}`);
      process.exit(1);
    }
    const editProbeEvents = await probeOk(pid, editProbe.versionId, cookie);
    const v2 = editProbeEvents.find((e) => e.type === 'version');
    if (!v2) {
      console.error('  ✗ 迭代 probe 收口失败');
      process.exit(1);
    }
    const q2 = inspectArtifact(v2.version.html, await fetchVersionFiles(v2.version.id));
    console.log(`\n  [迭代修改] "${EDIT_PROMPT}"  total=${((Date.now() - t2) / 1000).toFixed(1)}s`);
    console.log(
      `    version: v${v2.version.number} kind=${v2.version.kind} tokens=${v2.version.promptTokens}+${v2.version.completionTokens}`,
    );
    console.log(`    form=${q2.form}${q2.files ? ` files=${q2.files.join(', ')}` : ''}`);
    console.log(`    html: ${q2.bytes} bytes / ${q2.lines} lines  ${JSON.stringify(q2)}`);
    fs.writeFileSync(path.join(SHOTS, 'live-v2.html'), v2.version.html);
    assert.equal(v2.version.kind, 'edit');
    assert.equal(v2.version.number, 2);
    assert.notEqual(v2.version.html, html);
    assert.equal(q2.doctype, true);
    assert.equal(q2.localStorage, true);
    assert.equal(q2.externalScript, false);
    console.log('  ✓ 迭代修改通过 (sample: .screenshots/live-v2.html)');
  }

  console.log('\n✅ Live check passed\n');
}

main().catch((err) => {
  console.error('\n❌ Live check failed:', err?.message || err);
  process.exit(1);
});
