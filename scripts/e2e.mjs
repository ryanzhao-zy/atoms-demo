#!/usr/bin/env node
/**
 * 浏览器端到端验证（v1.0，mock 模式，本机 Chrome/Edge）：
 * 首页 → 生成(review) → 计划卡编辑 → 批准并构建 → 客户端运行时探测 → ready → 预览沙箱/交互 →
 * 刷新持久化 → 注入 bug → 探测 → 自愈 → ready → 版本回滚 → 发布 pinned/发布页 → 源码弹窗 → /admin → 移动端
 * 截图输出到 ./.screenshots/
 */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const SHOTS = path.join(process.cwd(), '.screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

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
    const m = fs.readFileSync('.env.local', 'utf8').match(/^ADMIN_TOKEN=(.*)$/m);
    if (m) return m[1].trim();
  } catch {
    /* ignore */
  }
  return '';
}

let passed = 0;
const ok = (name) => {
  passed += 1;
  console.log(`  ✓ ${name}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(fn, { timeout = 20000, interval = 150, label = 'condition' } = {}) {
  const start = Date.now();
  for (;;) {
    let v = null;
    try {
      v = await fn();
    } catch {
      v = null;
    }
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error(`waitUntil timeout: ${label}`);
    await sleep(interval);
  }
}

const browser = await chromium.launch({ executablePath, headless: true, args: process.env.CI ? ['--no-sandbox'] : [] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  // 当前预览 iframe（bridge=0，第二 origin）
  async function activePreviewFrame() {
    const src = await page.evaluate(() => {
      const f = Array.from(document.querySelectorAll('iframe')).find((el) => el.src.includes('/api/versions/') && el.src.includes('bridge=0'));
      return f ? f.src : '';
    });
    if (!src) return null;
    return page.frames().find((f) => f.url() === src) || null;
  }

  async function waitFrameReady(predicate = async () => true, label = 'preview frame') {
    return waitUntil(
      async () => {
        const f = await activePreviewFrame();
        if (!f) return null;
        await f.waitForSelector('h1', { timeout: 600 });
        if (!(await predicate(f))) return null;
        return f;
      },
      { timeout: 25000, label },
    );
  }

  // ── 1. 首页 ────────────────────────────────────────────────────────────────
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('h1');
  assert.ok((await page.locator('h1').first().innerText()).includes('把一句话'));
  await page.screenshot({ path: path.join(SHOTS, '01-home.png') });
  ok('首页渲染（模式选择：计划确认 / 一步直达）');

  // ── 2. 生成（review）→ 计划审批卡 ───────────────────────────────────────────
  await page.getByRole('button', { name: '待办清单' }).click();
  assert.ok((await page.locator('textarea').first().inputValue()).includes('待办清单'));
  await page.getByRole('button', { name: /生成应用/ }).click();
  await page.waitForURL(/\/project\/[0-9a-f-]+/, { timeout: 20000 });
  await page.waitForSelector('text=待你确认', { timeout: 15000 });
  const titleInput = page.locator('input[aria-label="计划标题"]');
  await titleInput.waitFor({ timeout: 10000 });
  assert.equal(await titleInput.inputValue(), '极简待办清单');
  ok('生成（review）：Mike 分诊 → Emma 计划 → 停留在计划审批卡');

  // ── 3. 编辑计划并批准 → 构建 → 客户端探测 → ready ───────────────────────────
  await titleInput.fill('极简待办 Pro');
  await page.getByRole('button', { name: '保存修改并生成' }).click();
  await page.waitForSelector('header:has-text("已保存")', { timeout: 30000 });
  await page.waitForSelector('header:has-text("1 个版本")', { timeout: 10000 });
  const frame1 = await waitFrameReady();
  const appTitle = await frame1.locator('h1').innerText();
  assert.ok(appTitle.includes('Pro'), `编辑后的计划标题应生效，实际: ${appTitle}`);
  const frameOrigin = new URL(frame1.url()).origin;
  assert.ok(frameOrigin.includes('127.0.0.1'), `预览 iframe 应与主站跨 origin，实际: ${frameOrigin}`);
  const canAccessParent = await frame1.evaluate(() => {
    try {
      return Boolean(window.parent.document.title);
    } catch {
      return false;
    }
  });
  assert.equal(canAccessParent, false, '生成的应用不应能访问宿主 DOM');
  const lsOk = await frame1.evaluate(() => {
    try {
      localStorage.setItem('__e2e', '1');
      return localStorage.getItem('__e2e') === '1';
    } catch {
      return false;
    }
  });
  assert.equal(lsOk, true, '预览 iframe 内 localStorage 应可用');
  assert.equal(await frame1.locator('#list li').count(), 3, '默认应有 3 条示例数据');
  await frame1.fill('#input', 'E2E 新增一条');
  await frame1.press('#input', 'Enter');
  await frame1.waitForFunction(() => document.querySelectorAll('#list li').length === 4, null, { timeout: 3000 });
  await sleep(300);
  await page.screenshot({ path: path.join(SHOTS, '02-workspace.png') });
  ok('编辑计划并批准 → 构建 → 运行时自检 → ready；跨 origin 隔离 / localStorage / 交互正常');

  // ── 4. 刷新：应用数据 + 项目数据持久化 ──────────────────────────────────────
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('header:has-text("已保存")', { timeout: 10000 });
  const frameReload = await waitFrameReady();
  assert.equal(await frameReload.locator('#list li').count(), 4, '刷新后应用内数据仍在（localStorage）');
  ok('刷新页面：应用数据与项目数据都持久化');

  // ── 5. 注入运行时错误 → 客户端探测 → 自愈 → v3 ready ─────────────────────────
  const composer = page.locator('textarea').last();
  await composer.fill('注入一个 bug 让页面报错');
  await composer.press('Enter');
  await page.waitForSelector('header:has-text("3 个版本")', { timeout: 30000 });
  await page.waitForSelector('header:has-text("已保存")', { timeout: 30000 });
  const healedFrame = await waitFrameReady(async (f) => (await f.locator('#mock-bug').count()) === 0, 'healed frame');
  await healedFrame.waitForSelector('#list li');
  assert.equal(await healedFrame.locator('#list li').count(), 4, '自愈后应用内数据保留');
  const bodyText = await page.locator('body').innerText();
  assert.ok(bodyText.includes('自动修复'), '界面应出现自动修复记录');
  await sleep(300);
  await page.screenshot({ path: path.join(SHOTS, '03-healed.png') });
  ok('对话迭代注入 bug → 探测捕获 runtime-error → Healer 自愈 v3 → 再探测 ready');

  // ── 6. 版本时间线：历史版本 + 回滚 ──────────────────────────────────────────
  const projectId = page.url().split('/project/')[1];
  await page.locator('aside button', { hasText: 'v1' }).first().click();
  await page.waitForSelector('button:has-text("恢复此版本")', { timeout: 5000 });
  await page.getByRole('button', { name: '恢复此版本' }).click();
  await page.waitForFunction(() => !document.body.innerText.includes('恢复此版本'), null, { timeout: 5000 });
  const detail = await (await fetch(`${BASE}/api/projects/${projectId}`)).json();
  assert.equal(detail.project.currentVersionId, detail.versions[0].id, '回滚后 currentVersionId 应指向 v1');
  assert.equal(detail.versions.length, 3, '回滚不删除历史');
  ok('版本时间线：预览历史版本 → 恢复为当前版本（历史保留）');

  // ── 7. 发布：pinned + 发布页 ───────────────────────────────────────────────
  await page.getByRole('button', { name: '发布' }).click();
  const shareInput = page.locator('input[readonly]');
  await shareInput.waitFor();
  const shareUrl = await shareInput.inputValue();
  assert.match(shareUrl, /\/p\/[a-z0-9]{10}$/, `发布链接格式: ${shareUrl}`);
  await page.getByRole('button', { name: /固定版本/ }).click();
  await waitUntil(async () => (await (await fetch(`${BASE}/api/projects/${projectId}`)).json()).project.publishMode === 'pinned', { label: 'pinned mode' });
  const pub = await context.newPage();
  await pub.goto(shareUrl, { waitUntil: 'networkidle' });
  const pubFrame = await waitUntil(
    async () => {
      const f = pub.frames().find((x) => x.url().includes('/api/versions/') && x.url().includes('bridge=0'));
      if (!f) return null;
      await f.waitForSelector('h1', { timeout: 500 });
      return f;
    },
    { label: 'published frame' },
  );
  assert.ok((await pubFrame.locator('h1').innerText()).includes('极简待办'));
  await pub.screenshot({ path: path.join(SHOTS, '04-published.png') });
  await pub.close();
  await page.locator('.fixed.inset-0').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
  ok('发布：切换固定版本 → /p/[slug] 新页面可打开并渲染');

  // ── 8. 查看源码弹窗 ────────────────────────────────────────────────────────
  await page.locator('button[title="查看源码"]').click();
  await page.waitForFunction(() => document.querySelector('pre')?.textContent?.includes('<!doctype html>'), null, { timeout: 5000 });
  await page.screenshot({ path: path.join(SHOTS, '05-code.png') });
  await page.keyboard.press('Escape');
  ok('查看源码弹窗：展示完整 HTML');

  // ── 9. /admin 线上运维台 ───────────────────────────────────────────────────────
  await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
  await page.locator('input[type=password]').fill(adminToken());
  await page.getByRole('button', { name: '加载' }).click();
  await page.waitForSelector('text=成功率', { timeout: 8000 });
  const adminText = await page.locator('body').innerText();
  assert.ok(adminText.includes('P50 / P95 / P99') || adminText.includes('TTFT'), '线上运维台应显示延迟指标');
  assert.ok(adminText.includes('probe'), '线上运维台应出现 probe runs');
  await page.screenshot({ path: path.join(SHOTS, '06-admin.png') });
  ok('线上运维台 /admin：ADMIN_TOKEN 鉴权 + summary + runs 明细');

  // ── 10. 移动端视口无横向溢出 ───────────────────────────────────────────────
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/project/${projectId}`, { waitUntil: 'networkidle' });
  await sleep(500);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `项目页移动端横向溢出 ${overflow}px`);
  await page.screenshot({ path: path.join(SHOTS, '07-workspace-mobile.png') });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('h1');
  const homeOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(homeOverflow <= 1, `首页移动端横向溢出 ${homeOverflow}px`);
  ok('移动端视口（390px）：首页与项目页均无横向溢出');

  // ── 11. 控制台干净 ─────────────────────────────────────────────────────────
  const ignorable = (t) =>
    t.includes('MOCK_RUNTIME_BUG') || t.includes('Download the React DevTools') || t.includes('Failed to load resource');
  const realConsole = consoleErrors.filter((t) => !ignorable(t));
  const realPageErrors = pageErrors.filter((t) => !t.includes('MOCK_RUNTIME_BUG'));
  assert.deepEqual(realConsole, [], `控制台错误: ${JSON.stringify(realConsole)}`);
  assert.deepEqual(realPageErrors, [], `未捕获异常: ${JSON.stringify(realPageErrors)}`);
  ok('无控制台错误 / 无未捕获异常 / 无 hydration 警告');

  console.log(`\n✅ E2E passed: ${passed} checks · 截图在 ${SHOTS}\n`);
} finally {
  await browser.close();
}
