#!/usr/bin/env node
/**
 * 浏览器端到端验证（使用本机 Chrome/Edge，不下载浏览器）：
 *   node scripts/e2e.mjs            # BASE_URL 默认 http://localhost:3000
 * 覆盖：首页 → 生成 → 项目工作台 → 预览隔离/localStorage → 刷新持久化 → 迭代 → 自愈 → 回滚 → 发布 → 源码弹窗 → 移动端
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
  ].find((p) => fs.existsSync(p));
assert.ok(executablePath, '未找到本机 Chrome / Edge');

let passed = 0;
const ok = (name) => {
  passed += 1;
  console.log(`  ✓ ${name}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(fn, { timeout = 15000, interval = 150, label = 'condition' } = {}) {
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

const browser = await chromium.launch({ executablePath, headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  // 当前激活预览 iframe 对应的 Playwright Frame
  async function activeIframe() {
    const src = await page.evaluate(() => {
      const f = Array.from(document.querySelectorAll('iframe')).find((el) => el.src.includes('bridge=1'));
      return f ? f.src : '';
    });
    if (!src) return null;
    return page.frames().find((f) => f.url() === src) || null;
  }

  // ── 1. 首页 ────────────────────────────────────────────────────────────────
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('h1');
  const h1 = await page.locator('h1').first().innerText();
  assert.ok(h1.includes('把一句话'), '首页标题渲染');
  await page.screenshot({ path: path.join(SHOTS, '01-home.png') });
  ok('首页渲染');

  // ── 2. 示例 chip → 生成 → 跳转项目页 ─────────────────────────────────────────
  await page.getByRole('button', { name: '待办清单' }).click();
  const filled = await page.locator('textarea').first().inputValue();
  assert.ok(filled.includes('待办清单'), '示例 chip 应填入输入框');
  await page.getByRole('button', { name: /生成应用/ }).click();
  await page.waitForURL(/\/project\/[0-9a-f-]+/, { timeout: 20000 });
  await page.waitForSelector('header:has-text("1 个版本")', { timeout: 15000 });
  ok('示例 chip 填入 → 生成 → 自动跳转项目工作台');

  // ── 3. 预览沙箱：跨 origin 隔离 + localStorage + 真实交互 ─────────────────────
  const frame1 = await waitUntil(
    async () => {
      const f = await activeIframe();
      if (!f) return null;
      await f.waitForSelector('h1', { timeout: 500 });
      return f;
    },
    { label: 'preview frame' },
  );
  const appTitle = await frame1.locator('h1').innerText();
  assert.ok(appTitle.includes('待办清单'), `iframe 应用标题: ${appTitle}`);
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
  await page.screenshot({ path: path.join(SHOTS, '02-workspace.png') });
  ok('预览沙箱：跨 origin 隔离 / localStorage 可用 / 真实交互（新增条目）');

  // ── 4. 刷新：应用数据 + 项目数据持久化 ───────────────────────────────────────
  await page.reload({ waitUntil: 'networkidle' });
  const frameReload = await waitUntil(
    async () => {
      const f = await activeIframe();
      if (!f) return null;
      await f.waitForSelector('#list li', { timeout: 500 });
      return f;
    },
    { label: 'frame after reload' },
  );
  assert.equal(await frameReload.locator('#list li').count(), 4, '刷新后应用内数据仍在（localStorage）');
  assert.ok((await page.locator('header').innerText()).includes('1 个版本'), '刷新后项目数据仍在（SQLite）');
  ok('刷新页面：应用数据（localStorage）与项目数据（数据库）都持久化');

  // ── 5. 对话迭代：v2（暗色主题） ─────────────────────────────────────────────
  const composer = page.locator('textarea').first();
  await composer.fill('把主题换成暗色');
  await composer.press('Enter');
  await page.waitForSelector('header:has-text("2 个版本")', { timeout: 15000 });
  const darkFrame = await waitUntil(
    async () => {
      const f = await activeIframe();
      if (!f) return null;
      if ((await f.locator('#mock-dark').count()) === 0) return null;
      return f;
    },
    { label: 'dark themed frame' },
  );
  await darkFrame.waitForSelector('#list li');
  assert.equal(await darkFrame.locator('#list li').count(), 4, '迭代后应用内数据保留');
  await page.screenshot({ path: path.join(SHOTS, '03-workspace-v2.png') });
  ok('对话迭代：生成 v2（暗色主题），应用数据保留');

  // ── 6. 注入运行时错误 → 自愈闭环 → v3 / v4 ────────────────────────────────
  await composer.fill('注入一个 bug 让页面报错');
  await composer.press('Enter');
  await page.waitForSelector('header:has-text("3 个版本")', { timeout: 15000 });
  // 新版本加载后约 900ms 抛出错误 → bridge postMessage → 宿主自动调用 heal → v4
  await page.waitForSelector('header:has-text("4 个版本")', { timeout: 15000 });
  const healedFrame = await waitUntil(
    async () => {
      const f = await activeIframe();
      if (!f) return null;
      await f.waitForSelector('#list li', { timeout: 500 });
      return f;
    },
    { label: 'healed frame' },
  );
  await sleep(1500); // 越过 bug 定时器窗口，确认不再抛错
  assert.equal(await healedFrame.locator('#mock-bug').count(), 0, '修复后不应再包含错误脚本');
  assert.equal(await healedFrame.locator('#list li').count(), 4, '自愈后应用内数据保留');
  const chatText = await page.locator('body').innerText();
  assert.ok(chatText.includes('自动修复'), '界面应出现自动修复记录');
  await page.screenshot({ path: path.join(SHOTS, '04-healed.png') });
  ok('自愈闭环：iframe 运行时错误 → bridge 上报 → Agent 自动修复为 v4');

  // ── 7. 版本时间线：预览历史版本 + 回滚 ──────────────────────────────────────
  const projectId = page.url().split('/project/')[1];
  await page.locator('aside button', { hasText: 'v1' }).first().click();
  await page.waitForSelector('button:has-text("恢复此版本")', { timeout: 5000 });
  await page.getByRole('button', { name: '恢复此版本' }).click();
  await page.waitForFunction(() => !document.body.innerText.includes('恢复此版本'), null, { timeout: 5000 });
  const detail = await (await fetch(`${BASE}/api/projects/${projectId}`)).json();
  assert.equal(detail.project.currentVersionId, detail.versions[0].id, '回滚后 currentVersionId 应指向 v1');
  assert.equal(detail.versions.length, 4, '回滚不应删除历史版本');
  ok('版本时间线：预览历史版本 → 恢复为当前版本（历史保留）');

  // ── 8. 发布链接：新页面直接可用 ─────────────────────────────────────────────
  await page.getByRole('button', { name: '发布' }).click();
  const shareInput = page.locator('input[readonly]');
  await shareInput.waitFor();
  const shareUrl = await shareInput.inputValue();
  assert.match(shareUrl, /\/p\/[a-z0-9]{10}$/, `发布链接格式: ${shareUrl}`);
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
  assert.ok((await pubFrame.locator('h1').innerText()).includes('待办清单'));
  await pub.screenshot({ path: path.join(SHOTS, '05-published.png') });
  await pub.close();
  await page.locator('.fixed.inset-0').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
  ok('发布链接：新页面直接打开并渲染应用');

  // ── 9. 查看源码弹窗 ─────────────────────────────────────────────────────────
  await page.locator('button[title="查看源码"]').click();
  await page.waitForFunction(() => document.querySelector('pre')?.textContent?.includes('<!doctype html>'), null, {
    timeout: 5000,
  });
  await page.screenshot({ path: path.join(SHOTS, '06-code.png') });
  await page.keyboard.press('Escape');
  ok('查看源码弹窗：展示完整 HTML');

  // ── 10. 移动端视口无横向溢出 ────────────────────────────────────────────────
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(500);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `项目页移动端横向溢出 ${overflow}px`);
  await page.screenshot({ path: path.join(SHOTS, '07-workspace-mobile.png') });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('h1');
  const homeOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(homeOverflow <= 1, `首页移动端横向溢出 ${homeOverflow}px`);
  await page.screenshot({ path: path.join(SHOTS, '08-home-mobile.png') });
  ok('移动端视口（390px）：首页与项目页均无横向溢出');

  // ── 11. 控制台干净 ──────────────────────────────────────────────────────────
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
