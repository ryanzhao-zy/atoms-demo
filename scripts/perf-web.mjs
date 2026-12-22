#!/usr/bin/env node
/**
 * Web 端性能验收（验收流程用，默认只跑 mock 实例）：
 *   BASE_URL=http://localhost:3100 ADMIN_TOKEN=... node scripts/perf-web.mjs
 *   pnpm perf:web
 *
 * 用 Playwright（本机 Chrome/Edge）检查首页与工作台的真实加载与交互指标：
 *   TTFB / FCP / LCP / CLS、>50ms 长任务、rAF 帧率、DOM 节点、资源体积、
 *   发布弹层打开响应、移动端 390px 无横向溢出、reduced-motion 降级、无控制台错误。
 * 真实模型实例需显式设置 ALLOW_LIVE_LOAD=1 才会运行，避免误消耗额度。
 */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const BUDGET = {
  ttfbMs: 1500,
  lcpMs: 2500,
  cls: 0.1,
  longTasks: 2,
  fps: 40,
  interactionMs: 1500,
};

const executablePath =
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
  ].find((p) => fs.existsSync(p));
assert.ok(executablePath, '未找到本机 Chrome / Edge');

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

const fmtMs = (n) => (n >= 1000 ? `${(n / 1000).toFixed(2)}s` : `${Math.round(n)}ms`);
const lcpValue = (m) => (m.lcp > 0 ? m.lcp : m.fcp);
const lcpText = (m) => (m.lcp > 0 ? `LCP ${fmtMs(m.lcp)}` : `LCP n/a（回退 FCP ${fmtMs(m.fcp)}）`);
const fmtKb = (n) => `${Math.round(n / 1024)}KB`;

async function installObservers(context) {
  await context.addInitScript(() => {
    const state = { lcp: 0, cls: 0, longtasks: [] };
    window.__perfObs = state;
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) state.lcp = Math.max(state.lcp, e.startTime);
      }).observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {
      /* unsupported */
    }
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (!e.hadRecentInput) state.cls += e.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch {
      /* unsupported */
    }
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) state.longtasks.push(Math.round(e.duration));
      }).observe({ type: 'longtask', buffered: true });
    } catch {
      /* unsupported */
    }
  });
}

async function measurePage(page) {
  await page.waitForLoadState('load');
  // 连续两帧确保首屏 paint / LCP 已产出（headless 下无交互时可能延迟首帧）
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  await page.waitForTimeout(700);
  const data = await page.evaluate(async () => {
    const nav = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByType('paint').find((p) => p.name === 'first-contentful-paint')?.startTime ?? 0;
    const obs = window.__perfObs || { lcp: 0, cls: 0, longtasks: [] };
    const fps = await new Promise((resolve) => {
      const times = [];
      const start = performance.now();
      const tick = (t) => {
        times.push(t);
        if (t - start < 1000) requestAnimationFrame(tick);
        else resolve(times.length > 1 ? ((times.length - 1) * 1000) / (times[times.length - 1] - times[0]) : 0);
      };
      requestAnimationFrame(tick);
    });
    const resources = performance.getEntriesByType('resource').reduce((sum, r) => sum + (r.transferSize || 0), 0);
    return {
      ttfb: nav ? Math.max(0, nav.responseStart - nav.startTime) : 0,
      fcp,
      lcp: obs.lcp,
      cls: obs.cls,
      longTasks: obs.longtasks,
      fps,
      domNodes: document.getElementsByTagName('*').length,
      resources,
      overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    };
  });
  return data;
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? '✓' : '✗'} ${name} · ${detail}`);
}

async function main() {
  const token = adminToken();
  assert.ok(token, '缺少 ADMIN_TOKEN（环境变量或 .env.local）');
  console.log(`\nWeb performance acceptance (Web 端性能验收) against ${BASE}\n`);
  const health = await (await fetch(`${BASE}/api/health/ready`)).json();
  assert.equal(health.ok, true, `健康检查失败：${JSON.stringify(health)}`);
  console.log(`    health: db=${health.db} llm=${health.llm?.mode}/${health.llm?.model}`);
  if (health.llm?.mode === 'live' && process.env.ALLOW_LIVE_LOAD !== '1') {
    console.error(
      '❌ 当前实例为 live 模型，拒绝执行 Web 端性能验收（避免误消耗额度）；确需执行请设置 ALLOW_LIVE_LOAD=1',
    );
    process.exit(1);
  }

  // 准备一条 ready 项目用于工作台 / 移动端验收（结束后清理）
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
  console.log(`    fixture: project=${project.id.slice(0, 8)}`);

  const ownerValue = cookie.split('=').slice(1).join('=');
  const hostname = new URL(BASE).hostname;
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: process.env.CI ? ['--no-sandbox'] : [],
  });

  try {
    const collectErrors = (page) => {
      const errors = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
      });
      page.on('pageerror', (err) => errors.push(`pageerror: ${err}`));
      return errors;
    };

    // ─── 桌面端：首页 + 工作台 ───
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await installObservers(context);
    await context.addCookies([{ name: 'nucleus_owner', value: ownerValue, domain: hostname, path: '/' }]);
    const page = await context.newPage();
    const errors = collectErrors(page);

    await page.goto(`${BASE}/`, { waitUntil: 'load' });
    const home = await measurePage(page);
    const homeOk =
      home.ttfb <= BUDGET.ttfbMs &&
      lcpValue(home) <= BUDGET.lcpMs &&
      home.cls <= BUDGET.cls &&
      home.longTasks.length <= BUDGET.longTasks &&
      home.fps >= BUDGET.fps;
    check(
      '首页（桌面 1440×900）',
      homeOk,
      `TTFB ${fmtMs(home.ttfb)} · FCP ${fmtMs(home.fcp)} · ${lcpText(home)} · CLS ${home.cls.toFixed(3)} · 长任务 ${home.longTasks.length}（${home.longTasks.join('/') || '0'}ms）· rAF ${Math.round(home.fps)}fps · DOM ${home.domNodes} · 资源 ${fmtKb(home.resources)}（预算：TTFB≤${BUDGET.ttfbMs}ms、LCP≤${BUDGET.lcpMs}ms、CLS≤${BUDGET.cls}、长任务≤${BUDGET.longTasks}、FPS≥${BUDGET.fps}）`,
    );
    check('首页无控制台错误', errors.length === 0, errors.length ? errors.slice(0, 2).join('; ') : '0 errors');

    // 工作台：等预览 iframe 出现后再取指标
    await page.goto(`${BASE}/project/${project.id}`, { waitUntil: 'load' });
    await page.waitForSelector('iframe[src*="/api/versions/"]', { timeout: 15000 }).catch(() => {});
    const ws = await measurePage(page);
    const previewCount = await page.locator('iframe[src*="/api/versions/"]').count();
    const wsOk =
      ws.ttfb <= BUDGET.ttfbMs &&
      lcpValue(ws) <= BUDGET.lcpMs &&
      ws.cls <= BUDGET.cls &&
      ws.longTasks.length <= BUDGET.longTasks &&
      ws.fps >= BUDGET.fps &&
      previewCount > 0;
    check(
      '工作台（桌面 1440×900）',
      wsOk,
      `TTFB ${fmtMs(ws.ttfb)} · FCP ${fmtMs(ws.fcp)} · ${lcpText(ws)} · CLS ${ws.cls.toFixed(3)} · 长任务 ${ws.longTasks.length}（${ws.longTasks.join('/') || '0'}ms）· rAF ${Math.round(ws.fps)}fps · DOM ${ws.domNodes} · 预览 iframe ${previewCount}`,
    );

    // 交互：打开发布弹层（不实际执行发布）
    let interactionMs = -1;
    try {
      const started = Date.now();
      await page.getByRole('button', { name: '发布', exact: true }).click();
      await page.locator('input[readonly]').first().waitFor({ state: 'visible', timeout: 5000 });
      interactionMs = Date.now() - started;
    } catch {
      interactionMs = -1;
    }
    check(
      '交互响应（打开发布弹层）',
      interactionMs >= 0 && interactionMs <= BUDGET.interactionMs,
      interactionMs >= 0 ? `${interactionMs}ms（预算 ≤ ${BUDGET.interactionMs}ms）` : '未找到发布按钮 / 分享链接',
    );
    check('工作台无控制台错误', errors.length === 0, errors.length ? errors.slice(0, 2).join('; ') : '0 errors');
    await context.close();

    // ─── 移动端 390px：无横向溢出 ───
    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    await installObservers(mobileContext);
    await mobileContext.addCookies([{ name: 'nucleus_owner', value: ownerValue, domain: hostname, path: '/' }]);
    const mobilePage = await mobileContext.newPage();
    const mobileErrors = collectErrors(mobilePage);
    await mobilePage.goto(`${BASE}/`, { waitUntil: 'load' });
    await mobilePage.waitForTimeout(400);
    const homeOverflow = await mobilePage.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    await mobilePage.goto(`${BASE}/project/${project.id}`, { waitUntil: 'load' });
    await mobilePage.waitForTimeout(600);
    const projectOverflow = await mobilePage.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    check(
      '移动端 390×844 无横向溢出',
      homeOverflow <= 1 && projectOverflow <= 1,
      `首页溢出 ${Math.max(0, homeOverflow)}px · 工作台溢出 ${Math.max(0, projectOverflow)}px`,
    );
    check(
      '移动端无控制台错误',
      mobileErrors.length === 0,
      mobileErrors.length ? mobileErrors.slice(0, 2).join('; ') : '0 errors',
    );
    await mobileContext.close();

    // ─── reduced-motion：星尘静止 ───
    const rmContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      reducedMotion: 'reduce',
      deviceScaleFactor: 1,
    });
    await installObservers(rmContext);
    const rmPage = await rmContext.newPage();
    const rmErrors = collectErrors(rmPage);
    await rmPage.goto(`${BASE}/`, { waitUntil: 'load' });
    let starfieldReduced = false;
    try {
      await rmPage.waitForFunction(
        () => document.querySelector('[data-testid="starfield"]')?.getAttribute('data-reduced') === 'true',
        null,
        { timeout: 5000 },
      );
      starfieldReduced = true;
    } catch {
      starfieldReduced = false;
    }
    check(
      'reduced-motion：星尘静止（data-reduced=true）',
      starfieldReduced && rmErrors.length === 0,
      starfieldReduced ? 'ok' : '未检测到 data-reduced=true',
    );
    await rmContext.close();
  } finally {
    await browser.close();
    if (process.env.PERF_KEEP !== '1') {
      await fetch(`${BASE}/api/projects/${project.id}`, { method: 'DELETE', headers: { cookie } }).catch(() => {});
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(
    `\n${failed.length === 0 ? '✅ Web performance acceptance passed' : '❌ Web performance acceptance failed'}: ${results.length - failed.length}/${results.length} checks`,
  );
  if (failed.length > 0) {
    for (const f of failed) console.log(`   - ${f.name}: ${f.detail}`);
    process.exit(1);
  }
  console.log(
    '  说明：mock 实例的基线门禁；更多页面路径 / 慢网 / live 模型请按 docs/09-上线收尾与性能专项.md 执行并归档。\n',
  );
}

main().catch((err) => {
  console.error('\n❌ Web performance acceptance error:', err?.message || err);
  process.exit(1);
});
