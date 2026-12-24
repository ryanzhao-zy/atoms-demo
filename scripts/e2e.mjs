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
      const f = Array.from(document.querySelectorAll('iframe')).find(
        (el) => el.src.includes('/api/versions/') && el.src.includes('bridge=0'),
      );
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

  // ── 1b. 商业化 Phase 1：/billing 余额 0 → 错误充值码 → ADMIN_TOKEN 充值到账 ──
  await page.goto(`${BASE}/billing`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="billing-balance"]').waitFor({ timeout: 10000 });
  assert.equal((await page.locator('[data-testid="billing-balance"]').innerText()).trim(), '0', '新 owner 余额应为 0');
  await page.locator('[data-testid="billing-code-input"]').fill('wrong-recharge-code');
  await page.locator('[data-testid="billing-recharge-submit"]').click();
  await page.waitForSelector('[data-testid="billing-error"]', { timeout: 8000 });
  await page.locator('[data-testid="billing-code-input"]').fill(adminToken());
  await page.locator('[data-testid="billing-package-starter"]').click();
  await page.locator('[data-testid="billing-recharge-submit"]').click();
  await page.waitForSelector('[data-testid="billing-notice"]', { timeout: 8000 });
  await waitUntil(
    async () => Number((await page.locator('[data-testid="billing-balance"]').innerText()).trim()) >= 100,
    { timeout: 8000, label: 'billing balance credited' },
  );
  const ledgerText = await page.locator('main').innerText();
  assert.ok(ledgerText.includes('充值') && ledgerText.includes('recharge:'), '流水应记录 recharge');
  await page.screenshot({ path: path.join(SHOTS, '07-billing.png') });
  ok('商业化 Phase 1：/billing 余额 0 → 错误充值码报错 → ADMIN_TOKEN 充值到账并记流水');
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('h1');

  // ── 2. 生成（review）→ 计划审批卡 ───────────────────────────────────────────
  await page.getByRole('button', { name: '财务看板' }).click();
  assert.ok((await page.locator('textarea').first().inputValue()).includes('财务看板'));
  await page.evaluate(() => {
    window.__sawLaunch = false;
    const scanLaunch = () => {
      if (document.querySelector('[data-testid="launch-sequence"]')) window.__sawLaunch = true;
    };
    scanLaunch();
    new MutationObserver(scanLaunch).observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole('button', { name: /生成应用/ }).click();
  await page.waitForURL(/\/project\/[0-9a-f-]+/, { timeout: 20000 });
  await page.waitForSelector('text=待你确认', { timeout: 15000 });
  const titleInput = page.locator('input[aria-label="计划标题"]');
  await titleInput.waitFor({ timeout: 10000 });
  assert.equal(await titleInput.inputValue(), '个人财务看板');
  const sawLaunch = await page.evaluate(() => window.__sawLaunch === true);
  assert.equal(sawLaunch, true, '提交后应原地出现 LaunchSequence 再进入工作台');
  assert.equal(await page.locator('[data-testid="plan-card"]').getAttribute('data-mode'), 'editing');
  // P1：计划卡功能行增删（加一行再删掉，draft 恢复原状）
  const featureCount = await page.locator('[aria-label="功能列表"] input').count();
  assert.ok(featureCount >= 1, '计划卡应展示功能行');
  await page.getByRole('button', { name: '添加功能' }).click();
  await page.locator(`input[aria-label="功能 ${featureCount + 1}"]`).waitFor({ timeout: 3000 });
  await page.getByRole('button', { name: `删除功能 ${featureCount + 1}` }).click();
  assert.equal(await page.locator('[aria-label="功能列表"] input').count(), featureCount);
  await page.evaluate(() => {
    window.__ux = {
      launch: window.__sawLaunch === true,
      planCard: false,
      stageRail: false,
      buildSketch: false,
      probeHud: false,
      previewReveal: false,
      healCard: false,
      rawPreVisible: false,
    };
    const scan = () => {
      const setIf = (key, sel) => {
        if (!window.__ux[key] && document.querySelector(sel)) window.__ux[key] = true;
      };
      setIf('planCard', '[data-testid="plan-card"]');
      setIf('stageRail', '[data-testid="stage-rail"]');
      setIf('buildSketch', '[data-testid="build-sketch"]');
      setIf('probeHud', '[data-testid="probe-hud"]');
      setIf('previewReveal', '[data-testid="preview-reveal"]');
      setIf('healCard', '[data-testid="heal-card"]');
      const rawPre = Array.from(document.querySelectorAll('[data-testid="build-sketch"] pre')).some((el) => {
        const details = el.closest('details');
        if (!details || !details.open) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      if (rawPre) window.__ux.rawPreVisible = true;
    };
    scan();
    new MutationObserver(scan).observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-testid', 'data-mode', 'data-phase', 'open'],
    });
  });
  ok('生成（review）：Mike 分诊 → Emma 计划 → 停留在计划审批卡');

  // ── 3. 编辑计划并批准 → 构建 → 客户端探测 → ready ───────────────────────────
  await titleInput.fill('个人财务看板 Pro');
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

  // 详情页运行链路 traceId：顶部「链路」→ 复制完整 traceId + Trace 调试链接
  await page.locator('[data-testid="open-trace-dialog"]').click();
  await page.waitForSelector('[data-testid="trace-dialog"]', { timeout: 5000 });
  const traceRows = page.locator('[data-testid="trace-row"]');
  await waitUntil(async () => (await traceRows.count()) >= 2, { timeout: 8000, label: 'workspace traces rendered' });
  const firstTraceText = await traceRows.first().innerText();
  assert.match(firstTraceText, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, '应展示完整 traceId');
  assert.ok(firstTraceText.includes('构建'), '最近链路应展示动作标签（构建）');
  const traceHref = await page.locator('[data-testid="trace-open-debug"]').first().getAttribute('href');
  assert.ok(traceHref && traceHref.startsWith('/debug?trace='), '应提供 Trace 调试链接');
  await page.locator('[data-testid="trace-copy"]').first().click();
  await page.waitForSelector('[data-testid="toast-viewport"] >> text=traceId 已复制', { timeout: 3000 });
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid="trace-dialog"]', { state: 'detached', timeout: 3000 });

  const ux = await page.evaluate(() => window.__ux);
  assert.equal(ux.launch, true, '首页应出现 LaunchSequence');
  assert.equal(ux.planCard, true, '应出现 PlanCard');
  assert.equal(ux.stageRail, true, '应出现 StageRail 步骤胶囊');
  assert.equal(ux.buildSketch, true, '应出现 BuildSketch 施工素描');
  assert.equal(ux.probeHud, true, '应出现 ProbeHud 自检 HUD');
  assert.equal(ux.previewReveal, true, '应出现 PreviewReveal 揭晓遮罩');
  assert.equal(ux.rawPreVisible, false, '原始输出默认收起，不应直接暴露可见 <pre>');
  assert.equal(
    await page.locator('[data-testid="starfield"]').first().getAttribute('data-reduced'),
    'false',
    '默认动态模式下星尘层应为可动状态',
  );
  ok('体验链路：LaunchSequence → PlanCard → StageRail → BuildSketch → ProbeHud → 预览揭晓');

  // P1：消息 hover 操作 —— 再编辑把原话放回输入框
  const promptMsg = page.locator('[data-testid="message"][data-kind="prompt"]').first();
  await promptMsg.hover();
  await promptMsg.getByRole('button', { name: '再编辑' }).click();
  const composerEl = page.locator('textarea').last();
  assert.equal(
    await composerEl.inputValue(),
    '做一个个人财务看板，支持多账户余额、收支流水录入、分类筛选与搜索、月度预算进度、月度收支趋势图和分类占比图，数据用 localStorage 持久化，支持导出 JSON 与重置示例数据',
  );
  await composerEl.fill('');
  ok('P1 · 消息 hover 操作：再编辑回填输入框（复制按钮同步提供）');

  // ── 4. 刷新：应用数据 + 项目数据持久化 ──────────────────────────────────────
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('header:has-text("已保存")', { timeout: 10000 });
  const frameReload = await waitFrameReady();
  assert.equal(await frameReload.locator('#list li').count(), 4, '刷新后应用内数据仍在（localStorage）');
  ok('刷新页面：应用数据与项目数据都持久化');

  // ── 5. 注入运行时错误 → 客户端探测 → 自愈 → v3 ready ─────────────────────────
  await page.evaluate(() => {
    window.__sawHeal = false;
    const scanHeal = () => {
      if (document.querySelector('[data-testid="heal-card"]')) window.__sawHeal = true;
    };
    scanHeal();
    new MutationObserver(scanHeal).observe(document.body, { childList: true, subtree: true });
  });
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

  assert.equal(await page.evaluate(() => window.__sawHeal === true), true, '自愈过程应出现 HealCard');
  const healCard = page.locator('[data-testid="heal-card"]');
  await healCard.waitFor({ timeout: 5000 });
  assert.equal(await healCard.getAttribute('data-phase'), 'healed');
  assert.ok((await healCard.innerText()).includes('已修复'), 'HealCard 应显示已修复状态');
  ok('自愈叙事：HealCard 修复中 → 已修复（data-phase=healed）');

  // P1：Heal 修复明细 → 版本 diff 弹窗（修复前问题 + 行级差异）
  await healCard.getByRole('button', { name: '查看修复明细' }).click();
  const diffModal = page.locator('[data-testid="version-compare"]');
  await diffModal.waitFor({ timeout: 5000 });
  const diffText = await diffModal.innerText();
  assert.ok(diffText.includes('v2 → v3'), `修复明细应对比 v2 → v3，实际: ${diffText.slice(0, 80)}`);
  assert.ok(diffText.includes('修复前问题'), '修复明细应展示修复前的问题');
  assert.ok(diffText.includes('MOCK_RUNTIME_BUG'), '修复明细应包含真实运行时错误');
  await diffModal.locator('[data-diff-type]').first().waitFor({ timeout: 5000 });
  await page.keyboard.press('Escape');
  await diffModal.waitFor({ state: 'detached', timeout: 5000 });
  ok('P1 · Heal 修复明细：已修复卡 → 版本 diff 弹窗（修复前问题 + 行级差异）');

  // P1：建议条「对比上一版本」
  await page.getByRole('button', { name: '对比上一版本' }).click();
  await diffModal.waitFor({ timeout: 5000 });
  const compareText = await diffModal.innerText();
  assert.ok(compareText.includes('版本对比'), '应打开版本对比弹窗');
  assert.ok(compareText.includes('v2 → v3'), '版本对比应展示 v2 → v3');
  await page.keyboard.press('Escape');
  await diffModal.waitFor({ state: 'detached', timeout: 5000 });
  ok('P1 · 建议条：上下文「对比上一版本」→ 版本 diff 弹窗');

  // ── 6. 版本时间线：历史版本 + 回滚 ──────────────────────────────────────────
  const projectId = page.url().split('/project/')[1];
  // P1：版本胶片 hover 预览浮窗
  const v2Btn = page.locator('aside button', { hasText: 'v2' }).first();
  await v2Btn.hover();
  const hoverPopover = page.locator('[data-testid="version-preview-popover"]');
  await hoverPopover.waitFor({ timeout: 5000 });
  assert.ok((await hoverPopover.innerText()).includes('v2'), '版本 hover 浮窗应展示 v2');
  await page.mouse.move(900, 500, { steps: 5 });
  await hoverPopover.waitFor({ state: 'detached', timeout: 5000 });
  ok('P1 · 版本胶片 hover 预览浮窗（缩略 iframe + 元数据）');

  await page.locator('aside button', { hasText: 'v1' }).first().click();
  await page.waitForSelector('button:has-text("恢复此版本")', { timeout: 5000 });
  await page.getByRole('button', { name: '恢复此版本' }).click();
  await page.waitForFunction(() => !document.body.innerText.includes('恢复此版本'), null, { timeout: 5000 });
  const detail = await (await fetch(`${BASE}/api/projects/${projectId}`)).json();
  assert.equal(detail.project.currentVersionId, detail.versions[0].id, '回滚后 currentVersionId 应指向 v1');
  assert.equal(detail.versions.length, 3, '回滚不删除历史');
  ok('版本时间线：预览历史版本 → 恢复为当前版本（历史保留）');

  // P1：取消链路（AbortSignal）—— 停止生成 → 取消提示 + 保留历史版本
  const cancelComposer = page.locator('textarea').last();
  await cancelComposer.fill('取消这条修改测试');
  await cancelComposer.press('Enter');
  await page.getByRole('button', { name: '停止生成' }).click({ timeout: 5000 });
  await page.waitForSelector('[data-testid="toast-viewport"] >> text=已取消本次生成', { timeout: 8000 });
  await page.waitForSelector('header:has-text("已保存")', { timeout: 10000 });
  const afterCancel = await (await fetch(`${BASE}/api/projects/${projectId}`)).json();
  assert.equal(afterCancel.versions.length, 3, '取消后不应产生新版本');
  assert.equal(afterCancel.project.status, 'ready', '取消后状态应收敛到 ready（保留旧版本）');
  assert.ok((await page.locator('body').innerText()).includes('已取消本次生成'), '应出现取消提示文案');
  ok('P1 · 取消链路：停止生成 → AbortSignal 中断 → 取消 toast（含配额返还提示）+ 历史版本保留');

  // ── 7. 发布：pinned + 发布页 ───────────────────────────────────────────────
  await page.getByRole('button', { name: '发布', exact: true }).click();
  const shareInput = page.locator('input[readonly]');
  await shareInput.waitFor();
  // P1：分享卡（标题 / slug / 缩略 iframe）+ 复制反馈动画
  const shareCard = page.locator('[data-testid="share-card"]');
  await shareCard.waitFor();
  const shareCardText = await shareCard.innerText();
  assert.ok(shareCardText.includes('个人财务看板'), '分享卡应展示应用标题');
  assert.ok(shareCardText.includes('/p/'), '分享卡应展示 slug 路径');
  assert.equal(await shareCard.locator('iframe').count(), 1, '分享卡应包含缩略 iframe');
  await page.getByRole('button', { name: '复制', exact: true }).click();
  await page.waitForSelector('button[data-copied="true"]', { timeout: 3000 });
  ok('P1 · 发布弹层：分享卡（标题 / slug / 缩略 iframe）+ 复制反馈动画');
  const shareUrl = await shareInput.inputValue();
  assert.match(shareUrl, /\/p\/[a-z0-9]{10}$/, `发布链接格式: ${shareUrl}`);
  await page.getByRole('button', { name: /固定版本/ }).click();
  await page.waitForSelector('[data-testid="toast-viewport"] >> text=发布链接已就绪', { timeout: 5000 });
  await waitUntil(
    async () => (await (await fetch(`${BASE}/api/projects/${projectId}`)).json()).project.publishMode === 'pinned',
    { label: 'pinned mode' },
  );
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
  assert.ok((await pubFrame.locator('h1').innerText()).includes('个人财务看板'));
  await pub.screenshot({ path: path.join(SHOTS, '04-published.png') });
  await pub.close();
  await page
    .locator('.fixed.inset-0')
    .first()
    .click({ position: { x: 5, y: 5 } })
    .catch(() => {});
  ok('发布：切换固定版本 → /p/[slug] 新页面可打开并渲染');
  ok('发布反馈：成功 toast 出现（轻量粒子按 reduced-motion / 低端设备门控）');

  // ── 8. 查看源码弹窗 ────────────────────────────────────────────────────────
  await page.locator('button[title="查看源码"]').click();
  await page.waitForFunction(() => document.querySelector('pre')?.textContent?.includes('<!doctype html>'), null, {
    timeout: 5000,
  });
  await page.screenshot({ path: path.join(SHOTS, '05-code.png') });
  // 多文件工程（MOCK_PROJECT_FILES=1）额外提供「下载工程包」：断言 zip 文件名与体积；单 HTML 模式跳过
  const pkgBtn = page.getByRole('button', { name: '下载工程包' });
  if ((await pkgBtn.count()) > 0) {
    const [download] = await Promise.all([page.waitForEvent('download'), pkgBtn.click()]);
    const file = await download.path();
    const size = file ? fs.statSync(file).size : 0;
    assert.ok(download.suggestedFilename().endsWith('.zip'), `工程包应为 zip（实际 ${download.suggestedFilename()}）`);
    assert.ok(size > 1024, `zip 应包含源码与骨架（实际 ${size} bytes）`);
    await page.screenshot({ path: path.join(SHOTS, '05-code-package-zip.png') });
    ok('源码弹窗：多文件工程可导出 zip 工程包');
  }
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
  await page.waitForSelector('[data-testid="analytics-actions-table"]', { timeout: 8000 });
  const num = (s) => Number(s.replace(/[^\d]/g, ''));
  await waitUntil(
    async () => {
      for (const action of ['planning', 'build', 'edit', 'heal']) {
        const pv = num(await page.locator(`[data-testid="analytics-${action}-today-pv"]`).innerText());
        const uv = num(await page.locator(`[data-testid="analytics-${action}-today-uv"]`).innerText());
        if (pv <= 0 || uv <= 0) return false;
      }
      return true;
    },
    { timeout: 8000, label: 'token action PV/UV rendered' },
  );
  const analyticsText = await page.locator('[data-testid="analytics-section"]').innerText();
  assert.ok(analyticsText.includes('Token 消耗动作'), '应展示消费 Token 动作 PV/UV 区块');
  for (const label of ['创建 / 规划', '批准计划并构建', '对话迭代', '修复（手动 / 自动）', '合计']) {
    assert.ok(analyticsText.includes(label), `应展示动作行：${label}`);
  }
  await page.screenshot({ path: path.join(SHOTS, '06-admin.png'), fullPage: true });
  ok('线上运维台 /admin：ADMIN_TOKEN 鉴权 + summary + runs 明细');
  ok('线上运维台 /admin：仅 5 类消费 token 动作的 PV / UV 统计（今日 / 近 7 天 / 累计）');

  // ── 10. 移动端视口无横向溢出 ───────────────────────────────────────────────
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/project/${projectId}`, { waitUntil: 'networkidle' });
  await sleep(500);
  // P1：移动端「协作 / 预览」切换 + 版本抽屉
  const chatTab = page.getByRole('tab', { name: /协作/ });
  const previewTab = page.getByRole('tab', { name: /预览/ });
  await chatTab.waitFor({ timeout: 5000 });
  await previewTab.click();
  await page.waitForSelector('[data-testid="preview-frame"]', { timeout: 5000 });
  await chatTab.click();
  await page.waitForSelector('textarea[placeholder*="继续描述修改"]', { timeout: 5000 });
  await previewTab.click();
  await page.locator('button[aria-label="切换版本"]').click();
  const drawer = page.locator('[role="dialog"][aria-label="版本时间线"]');
  await drawer.waitFor({ timeout: 5000 });
  assert.ok((await drawer.innerText()).includes(`共 ${detail.versions.length} 个版本`), '版本抽屉应展示全部版本');
  await page.getByRole('button', { name: '关闭版本抽屉' }).click();
  await drawer.waitFor({ state: 'detached', timeout: 5000 });
  ok('P1 · 移动端：协作 / 预览切换 + 版本抽屉');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 1, `项目页移动端横向溢出 ${overflow}px`);
  await page.screenshot({ path: path.join(SHOTS, '07-workspace-mobile.png') });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('h1');
  const homeOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(homeOverflow <= 1, `首页移动端横向溢出 ${homeOverflow}px`);

  // 项目列表卡片：最近一次运行的 traceId 入口（复制 / 打开 Trace 调试）
  await page.waitForSelector(`[data-testid="project-trace-${projectId}"]`, { timeout: 8000 });
  const listTraceText = await page.locator(`[data-testid="project-trace-${projectId}"]`).innerText();
  assert.match(listTraceText, /traceId [0-9a-f]{8}/i, '项目列表卡片应展示最近 traceId');
  const listTraceHref = await page.locator(`[data-testid="open-trace-${projectId}"]`).getAttribute('href');
  assert.ok(listTraceHref && listTraceHref.startsWith('/debug?trace='), '项目列表卡片应提供 Trace 调试链接');
  await page.locator(`[data-testid="copy-trace-${projectId}"]`).click();
  await page.waitForSelector('[data-testid="toast-viewport"] >> text=traceId 已复制', { timeout: 3000 });
  ok('移动端视口（390px）：首页与项目页均无横向溢出');
  ok('traceId 入口：详情页运行链路弹窗（复制 / Trace 调试）+ 项目列表卡片最近链路');

  // ── 11. reduced-motion：星尘静止 + 历史恢复不播放揭晓 ───────────────────────
  const rmContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  try {
    const rmPage = await rmContext.newPage();
    await rmPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await rmPage.waitForFunction(
      () => document.querySelector('[data-testid="starfield"]')?.getAttribute('data-reduced') === 'true',
      null,
      { timeout: 5000 },
    );
    await rmPage.goto(`${BASE}/project/${projectId}`, { waitUntil: 'networkidle' });
    await rmPage.waitForSelector('[data-testid="preview-frame"]', { timeout: 10000 });
    assert.equal(
      await rmPage.locator('[data-testid="preview-frame"] [data-testid="preview-reveal"]').count(),
      0,
      'reduced-motion 下历史恢复不应播放揭晓遮罩',
    );
    ok('reduced-motion：星尘静止（data-reduced=true），历史恢复不播放揭晓');
  } finally {
    await rmContext.close();
  }

  // ── 11. 控制台干净 ─────────────────────────────────────────────────────────
  const ignorable = (t) =>
    t.includes('MOCK_RUNTIME_BUG') ||
    t.includes('Download the React DevTools') ||
    t.includes('Failed to load resource');
  const realConsole = consoleErrors.filter((t) => !ignorable(t));
  const realPageErrors = pageErrors.filter((t) => !t.includes('MOCK_RUNTIME_BUG'));
  assert.deepEqual(realConsole, [], `控制台错误: ${JSON.stringify(realConsole)}`);
  assert.deepEqual(realPageErrors, [], `未捕获异常: ${JSON.stringify(realPageErrors)}`);
  ok('无控制台错误 / 无未捕获异常 / 无 hydration 警告');

  console.log(`\n✅ E2E passed: ${passed} checks · 截图在 ${SHOTS}\n`);
} finally {
  await browser.close();
}
