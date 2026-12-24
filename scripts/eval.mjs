#!/usr/bin/env node
/**
 * 评测 harness（NUC-123）：对运行中的实例逐条跑评测集（fast 模式 + 真实浏览器运行时探测 + 自愈闭环）。
 *   node scripts/eval.mjs                           # 全量 10 条（docs/eval/prompts.json）
 *   node scripts/eval.mjs --limit 3                 # 只跑前 N 条
 *   node scripts/eval.mjs --only todo,pomodoro      # 只跑指定 id
 *   node scripts/eval.mjs --report docs/eval/report-2026-12-21.md
 * 指标：可运行率（最终 ready）、静态校验重试率、自愈触发率 / 成功率、布局缺陷命中数、TTFT、构建时长、tokens、成本估算。
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { analyzeLayout, sampleLayoutGeometry } from '../src/lib/layout-check.ts';

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const args = process.argv.slice(2);
const argVal = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const PROMPTS_FILE = argVal('--prompts') || path.join(process.cwd(), 'docs', 'eval', 'prompts.json');
const today = new Date().toISOString().slice(0, 10);
const REPORT_PATH = argVal('--report') || path.join(process.cwd(), 'docs', 'eval', `report-${today}.md`);
const LIMIT = Number(argVal('--limit') || 0);
const ONLY = (argVal('--only') || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const PROBE_WINDOW_MS = 2500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

function chromePath() {
  return (
    process.env.CHROME_PATH ||
    [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium-browser',
      '/usr/bin/chromium',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ].find((p) => fs.existsSync(p))
  );
}

async function readSSE(res) {
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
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

const pct = (sorted, p) => {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
};
const fmtSec = (ms) => (ms ? `${(ms / 1000).toFixed(1)}s` : '–');
const fmtMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);

async function main() {
  const prompts = JSON.parse(fs.readFileSync(PROMPTS_FILE, 'utf8'));
  let selected = prompts;
  if (ONLY.length > 0) selected = selected.filter((p) => ONLY.includes(p.id));
  if (LIMIT > 0) selected = selected.slice(0, LIMIT);

  const health = await (await fetch(`${BASE}/api/health/ready`)).json();
  const mode = health.llm?.mode ?? 'unknown';
  const model = health.llm?.model ?? 'unknown';
  const token = adminToken();
  const browser = await chromium.launch({
    executablePath: chromePath(),
    headless: true,
    args: process.env.CI ? ['--no-sandbox'] : [],
  });
  console.log(`\nEval: ${selected.length} prompts · ${mode}/${model} · db=${health.db} · ${BASE}`);

  async function probeRuntime(versionId) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const issues = [];
    const seen = new Set();
    page.on('pageerror', (err) => {
      const message = String(err?.message || err);
      if (/ResizeObserver loop/i.test(message) || seen.has(message)) return;
      seen.add(message);
      issues.push({ code: 'RUNTIME_ERROR', severity: 'blocker', message: message.slice(0, 300) });
    });
    try {
      await page.goto(`${BASE}/api/versions/${versionId}/raw?bridge=0`, { waitUntil: 'load', timeout: 20_000 });
      // 双视口:390 手机 + 1280 桌面复采(治 100vw 含滚动条等仅宽视口现形的几何问题),与工作台探针同口径
      const viewports = [
        { w: 390, h: 844, wait: PROBE_WINDOW_MS },
        { w: 1280, h: 800, wait: 1200 },
      ];
      for (const vp of viewports) {
        if (vp.w !== viewports[0].w) await page.setViewportSize({ width: vp.w, height: vp.h });
        await sleep(vp.wait);
        // 布局几何：与工作台探针同一判定口径（analyzeLayout 纯函数）
        const geom = await page.evaluate(sampleLayoutGeometry);
        const layoutIssues = analyzeLayout(geom);
        for (const issue of layoutIssues) {
          issue.message = `[${vp.w}px] ${issue.message}`;
          const key = `${issue.code}:${issue.message}`;
          if (seen.has(key)) continue;
          seen.add(key);
          issues.push(issue);
        }
      }
    } catch (err) {
      issues.push({ code: 'PROBE_ERROR', severity: 'warning', message: String(err?.message || err).slice(0, 200) });
    }
    await page.close().catch(() => {});
    return issues;
  }

  const rows = [];
  for (const item of selected) {
    const t0 = Date.now();
    const rec = {
      id: item.id,
      prompt: item.prompt,
      title: '',
      status: 'failed',
      totalMs: 0,
      planMs: 0,
      buildMs: 0,
      ttftMs: 0,
      tokens: 0,
      cost: 0,
      lines: 0,
      bytes: 0,
      staticRetries: 0,
      healed: false,
      healOk: false,
      versions: 0,
      error: null,
      warnings: 0,
      layoutIssues: 0,
    };
    try {
      const res = await fetch(`${BASE}/api/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `eval-${item.id}-${t0}` },
        body: JSON.stringify({ prompt: item.prompt, mode: 'fast' }),
      });
      const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
      let events = await readSSE(res);
      let probeReq = [...events].reverse().find((e) => e.type === 'probe_request');
      const projectEv = events.find((e) => e.type === 'project');
      const planEv = events.find((e) => e.type === 'plan_draft');
      const planApproved = events.find((e) => e.type === 'plan_approved');
      const probeEvs = [];
      if (planEv) rec.title = planEv.plan.title;
      if (planApproved && planEv) rec.buildMs = planApproved.ts - planEv.ts;
      rec.planMs = planEv && projectEv ? planEv.ts - events[0].ts : 0;

      let probeRounds = 0;
      while (probeReq && probeRounds < 4) {
        probeRounds += 1;
        const issues = await probeRuntime(probeReq.versionId);
        // 上一轮（构建/迭代/自愈）到 probe_request 的耗时
        const lastBuildStart = planApproved?.ts ?? t0;
        if (probeRounds === 1) rec.buildMs = probeReq.ts - lastBuildStart;
        rec.warnings += issues.filter((i) => i.severity === 'warning').length;
        rec.layoutIssues += issues.filter(
          (i) => String(i.code).startsWith('LAYOUT_') || i.code === 'CONTROL_OFFSCREEN',
        ).length;
        const blockers = issues.filter((i) => i.severity !== 'warning');
        const probeRes = await fetch(`${BASE}/api/projects/${projectEv.project.id}/probe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie },
          body: JSON.stringify({ versionId: probeReq.versionId, ok: blockers.length === 0, issues: blockers }),
        });
        const roundEvents = await readSSE(probeRes);
        probeEvs.push(...roundEvents);
        if (roundEvents.some((e) => e.type === 'heal')) {
          rec.healed = true;
          rec.healOk = roundEvents.some((e) => e.type === 'heal' && e.ok === true);
        }
        const lastDone = [...roundEvents].reverse().find((e) => e.type === 'done');
        if (lastDone && lastDone.status === 'ready') break;
        const nextProbe = [...roundEvents].reverse().find((e) => e.type === 'probe_request');
        if (!nextProbe) break;
        probeReq = nextProbe;
      }
      rec.totalMs = Date.now() - t0;

      const all = [...events, ...probeEvs];
      rec.staticRetries = all.filter((e) => e.type === 'verify' && e.stage === 'static' && !e.ok).length;
      rec.error = all.find((e) => e.type === 'error')?.message ?? null;

      const detail = await (await fetch(`${BASE}/api/projects/${projectEv.project.id}`)).json();
      rec.status = detail.project.status;
      rec.title = detail.project.title || rec.title;
      rec.versions = detail.versions.length;
      const current =
        detail.versions.find((v) => v.id === detail.project.currentVersionId) ??
        detail.versions[detail.versions.length - 1];
      if (current) {
        rec.tokens = current.promptTokens + current.completionTokens;
        const html = await (await fetch(`${BASE}/api/versions/${current.id}/raw?bridge=0`)).text();
        rec.lines = html.split('\n').length;
        rec.bytes = Buffer.byteLength(html, 'utf8');
      }
      if (token) {
        const admin = await (
          await fetch(`${BASE}/api/admin/runs?limit=1000`, { headers: { 'x-admin-token': token } })
        ).json();
        const projRuns = (admin.runs ?? []).filter((r) => r.projectId === projectEv.project.id);
        rec.cost = Number(projRuns.reduce((n, r) => n + (r.costEst || 0), 0).toFixed(4));
        const buildRun = projRuns.find((r) => r.kind === 'build');
        rec.ttftMs = buildRun?.ttftMs ?? 0;
      }
    } catch (err) {
      rec.error = String(err?.message || err);
      rec.totalMs = Date.now() - t0;
    }
    rows.push(rec);
    console.log(
      `  ${rec.status === 'ready' ? '✓' : '✗'} ${rec.id.padEnd(10)} ${rec.title.slice(0, 14).padEnd(14)} status=${rec.status} total=${fmtSec(rec.totalMs)} plan=${fmtSec(rec.planMs)} build=${fmtSec(rec.buildMs)} tokens=${rec.tokens} ${rec.healed ? `heal=${rec.healOk ? 'ok' : 'fail'}` : ''}${rec.error ? ` err=${rec.error.slice(0, 50)}` : ''}`,
    );
  }
  await browser.close();

  // ── 汇总 ────────────────────────────────────────────────────────────────────
  const okRows = rows.filter((r) => r.status === 'ready');
  const passRate = rows.length ? okRows.length / rows.length : 0;
  const healedRows = rows.filter((r) => r.healed);
  const healOkRows = rows.filter((r) => r.healed && r.healOk);
  const retryRows = rows.filter((r) => r.staticRetries > 0);
  const sorted = (key) =>
    rows
      .map((r) => r[key])
      .filter((n) => n > 0)
      .sort((a, b) => a - b);
  const totalSorted = sorted('totalMs');
  const buildSorted = sorted('buildMs');
  const ttftSorted = sorted('ttftMs');
  const sum = (key) => rows.reduce((n, r) => n + r[key], 0);

  const md = [];
  md.push(`# Nucleus v1.0 评测报告（${today}）`);
  md.push('');
  md.push(
    `- 目标实例：\`${BASE}\` · 存储 \`${health.db}\` · 模型模式 **${mode}** / \`${model}\` · 评测集 \`docs/eval/prompts.json\`（${selected.length} 条）`,
  );
  md.push(`- 运行方式：\`mode=fast\`（自动批准计划 → 构建 → 真实浏览器运行时探测 → 失败自愈 → 复验）`);
  md.push(`- 生成时间：${new Date().toISOString()}`);
  md.push('');
  md.push('## 汇总指标');
  md.push('');
  md.push('| 指标 | 结果 |');
  md.push('|---|---|');
  md.push(`| 可运行率（最终 ready） | **${(passRate * 100).toFixed(1)}%**（${okRows.length}/${rows.length}） |`);
  md.push(
    `| 静态校验重试率（≥1 次回灌修复） | ${((retryRows.length / rows.length) * 100).toFixed(1)}%（${retryRows.length}/${rows.length}） |`,
  );
  md.push(
    `| 自愈触发率 / 成功率 | ${((healedRows.length / rows.length) * 100).toFixed(1)}%（${healedRows.length}/${rows.length}） / ${healedRows.length ? ((healOkRows.length / healedRows.length) * 100).toFixed(0) + '%' : '—'} |`,
  );
  const layoutRows = rows.filter((r) => r.layoutIssues > 0);
  md.push(
    `| 布局缺陷（探针几何判定：溢出 / 网格错位 / 控件不可达） | ${layoutRows.length}/${rows.length} 条产物命中，累计 ${sum('layoutIssues')} 项 |`,
  );
  md.push(`| 端到端时长 P50 / P95 | ${fmtSec(pct(totalSorted, 50))} / ${fmtSec(pct(totalSorted, 95))} |`);
  md.push(`| 构建阶段 P50 / P95 | ${fmtSec(pct(buildSorted, 50))} / ${fmtSec(pct(buildSorted, 95))} |`);
  md.push(`| 构建首 token（TTFT）P50 | ${fmtMs(pct(ttftSorted, 50))} |`);
  md.push(
    `| 平均 tokens / 平均成本估算 | ${rows.length ? Math.round(sum('tokens') / rows.length) : 0} / ${rows.length ? (sum('cost') / rows.length).toFixed(4) : 0} |`,
  );
  md.push(`| 合计 tokens / 成本估算 | ${sum('tokens')} / ${sum('cost').toFixed(4)} |`);
  md.push('');
  md.push('## 逐条结果');
  md.push('');
  md.push('| # | id | 产物标题 | 状态 | 总时长 | 规划 | 构建 | TTFT | tokens | 成本 | 行数 | 静态重试 | 自愈 | 错误 |');
  md.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  rows.forEach((r, i) => {
    const heal = r.healed ? (r.healOk ? '成功' : '失败') : '—';
    md.push(
      `| ${i + 1} | ${r.id} | ${r.title.replace(/\|/g, '/')} | ${r.status === 'ready' ? '✅ ready' : '❌ ' + r.status} | ${fmtSec(r.totalMs)} | ${fmtSec(r.planMs)} | ${fmtSec(r.buildMs)} | ${fmtMs(r.ttftMs)} | ${r.tokens} | ${r.cost} | ${r.lines} | ${r.staticRetries} | ${heal} | ${(r.error ?? '—').replace(/\|/g, '/').slice(0, 60)} |`,
    );
  });
  md.push('');
  md.push('## 结论与调优');
  md.push('');
  md.push(
    `- 可运行率 ${(passRate * 100).toFixed(1)}%（目标 ≥ 95%）；静态重试率 ${((retryRows.length / rows.length) * 100).toFixed(1)}%；自愈触发 ${healedRows.length} 次，成功 ${healOkRows.length} 次。`,
  );
  md.push('- 调优记录见本文件下方「调优对比」（NUC-124）。');
  md.push('');

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, md.join('\n'));
  console.log(`\nReport: ${REPORT_PATH}`);
  console.log(
    `Pass rate: ${(passRate * 100).toFixed(1)}% (${okRows.length}/${rows.length}) · healed ${healedRows.length} (ok ${healOkRows.length}) · retries ${retryRows.length}`,
  );
  if (passRate < 1) process.exitCode = 1;
}

main().catch((err) => {
  console.error('\n❌ Eval failed:', err?.message || err);
  process.exit(1);
});
