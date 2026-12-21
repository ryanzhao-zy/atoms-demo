#!/usr/bin/env node
/**
 * 真实模型自检（需要服务端已配置 LLM_API_KEY 并处于 live 模式）：
 *   node scripts/live-check.mjs              # 1 次初始生成
 *   node scripts/live-check.mjs --edit       # 额外跑 1 次迭代修改
 *   node scripts/live-check.mjs --prompt "做一个投票器…"
 *
 * 输出：各阶段耗时、首 token 延迟、token 用量、产物大小与静态质量项；样本 HTML 保存到 .screenshots/
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const args = process.argv.slice(2);
const argPromptIdx = args.indexOf('--prompt');
const PROMPT = argPromptIdx >= 0 && args[argPromptIdx + 1] ? args[argPromptIdx + 1] : '做一个极简待办清单，支持分类、状态筛选和进度统计';
const WITH_EDIT = args.includes('--edit');
const EDIT_PROMPT = '把主题色改成绿色，并在页面标题下方加一行副标题“由 Nucleus 生成”';

const SHOTS = path.join(process.cwd(), '.screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

async function runSSE(res, onEvent) {
  assert.equal(res.status, 200, `HTTP ${res.status}`);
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
    inlineStyle: /<style[\s>]/i.test(html),
    script: /<script[\s>]/i.test(html),
    localStorage: /localStorage/i.test(html),
    externalScript: /<script[^>]+src=/i.test(html),
    externalLink: /<link[^>]+href=["']https?:/i.test(html),
    todos: (html.match(/TODO|FIXME|占位/g) || []).length,
    buttons: (html.match(/<button/g) || []).length,
    inputs: (html.match(/<input|<select|<textarea/g) || []).length,
  };
}

const ac = () => AbortSignal.timeout(300_000);

async function main() {
  console.log(`\nLive check against ${BASE}`);
  const health = await (await fetch(`${BASE}/api/health`)).json();
  console.log(`  health: db=${health.db} llm=${health.llm?.mode}/${health.llm?.model}`);
  if (health.llm?.mode !== 'live') {
    console.error('  ✗ 当前是 Mock 模式：请先在 .env.local 配置 LLM_PROVIDER=openai / LLM_API_KEY / LLM_MODEL 并重启服务');
    process.exit(2);
  }

  // ── 初始生成 ──────────────────────────────────────────────────────────────
  const t0 = Date.now();
  let firstDeltaAt = 0;
  let planAt = 0;
  const stageAt = {};
  const events = await runSSE(
    await fetch(`${BASE}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: PROMPT }),
      signal: ac(),
    }),
    (ev) => {
      const dt = Date.now() - t0;
      if (ev.type === 'delta' && !firstDeltaAt) firstDeltaAt = dt;
      if (ev.type === 'plan' && !planAt) planAt = dt;
      if (ev.type === 'stage' && ev.status === 'start' && !stageAt[ev.agent]) stageAt[ev.agent] = dt;
    },
  );
  const totalMs = Date.now() - t0;

  const projectEv = events.find((e) => e.type === 'project');
  const planEv = events.find((e) => e.type === 'plan');
  const versionEv = events.find((e) => e.type === 'version');
  const errorEv = events.find((e) => e.type === 'error');
  const doneEv = events.find((e) => e.type === 'done');
  const deltaCount = events.filter((e) => e.type === 'delta').length;

  if (!versionEv) {
    console.error(`  ✗ 初始生成失败: ${errorEv?.message ?? 'no version event'}`);
    process.exit(1);
  }
  const html = versionEv.version.html;
  const q = inspectHtml(html);
  console.log(`\n  [初始生成] "${planEv?.plan?.title ?? '?'}"  ${PROMPT}`);
  console.log(`    plan: ${JSON.stringify(planEv?.plan)}`);
  console.log(`    stages: ${JSON.stringify(stageAt)}  plan@${planAt}ms  firstDelta@${firstDeltaAt}ms  total=${(totalMs / 1000).toFixed(1)}s  deltas=${deltaCount}`);
  console.log(`    version: v${versionEv.version.number} kind=${versionEv.version.kind} serverDuration=${(versionEv.version.durationMs / 1000).toFixed(1)}s tokens=${versionEv.version.promptTokens}+${versionEv.version.completionTokens} model=${versionEv.version.model}`);
  console.log(`    html: ${q.bytes} bytes / ${q.lines} lines  ${JSON.stringify(q)}`);
  fs.writeFileSync(path.join(SHOTS, 'live-v1.html'), html);

  assert.equal(doneEv?.status, 'ready', 'done 状态应为 ready');
  assert.equal(q.doctype, true, '应有 doctype');
  assert.equal(q.script, true, '应含 <script>');
  assert.equal(q.localStorage, true, '应使用 localStorage');
  assert.equal(q.externalScript, false, '不应引用外部脚本');
  assert.equal(q.externalLink, false, '不应引用外部样式');
  assert.ok(q.buttons >= 2, `应有真实可交互按钮（实际 ${q.buttons} 个）`);
  assert.equal(q.todos, 0, '不应含 TODO/占位');
  console.log(`  ✓ 初始生成通过  → /project/${projectEv.project.id}  (sample: .screenshots/live-v1.html)`);

  // ── 迭代修改（可选）──────────────────────────────────────────────────────
  if (WITH_EDIT) {
    const t1 = Date.now();
    const editEvents = await runSSE(
      await fetch(`${BASE}/api/projects/${projectEv.project.id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: EDIT_PROMPT }),
        signal: ac(),
      }),
    );
    const editVersion = editEvents.find((e) => e.type === 'version');
    const editError = editEvents.find((e) => e.type === 'error');
    if (!editVersion) {
      console.error(`  ✗ 迭代修改失败: ${editError?.message ?? 'no version event'}`);
      process.exit(1);
    }
    const q2 = inspectHtml(editVersion.version.html);
    console.log(`\n  [迭代修改] "${EDIT_PROMPT}"`);
    console.log(`    version: v${editVersion.version.number} kind=${editVersion.version.kind} total=${((Date.now() - t1) / 1000).toFixed(1)}s tokens=${editVersion.version.promptTokens}+${editVersion.version.completionTokens}`);
    console.log(`    html: ${q2.bytes} bytes / ${q2.lines} lines  ${JSON.stringify(q2)}`);
    fs.writeFileSync(path.join(SHOTS, 'live-v2.html'), editVersion.version.html);
    assert.equal(editVersion.version.kind, 'edit');
    assert.equal(editVersion.version.number, 2);
    assert.notEqual(editVersion.version.html, html, '迭代后的 HTML 应与 v1 不同');
    assert.equal(q2.doctype, true);
    assert.equal(q2.localStorage, true);
    assert.equal(q2.externalScript, false);
    console.log(`  ✓ 迭代修改通过 (sample: .screenshots/live-v2.html)`);
  }

  console.log('\n✅ Live check passed\n');
}

main().catch((err) => {
  console.error('\n❌ Live check failed:', err?.message || err);
  process.exit(1);
});
