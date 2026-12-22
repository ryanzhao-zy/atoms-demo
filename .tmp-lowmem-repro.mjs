import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LAYER = process.argv[2] || 'B'; // B = renderer OOM kill monitor; A = V8 JS heap logical cap
const APP_URL = process.env.APP_URL || 'http://localhost:3123';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const MONITOR = 'D:/脚本/lowmem_chrome_monitor.ps1';
const OUT = path.resolve('.screenshots/lowmem');
fs.mkdirSync(OUT, { recursive: true });

const ts = Date.now();
const tag = `nucleus-lowmem-${LAYER.toLowerCase()}-${ts}`;
const profileDir = path.join(os.tmpdir(), tag);
const port = LAYER === 'B' ? 9231 : 9232;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const summary = { layer: LAYER, appUrl: APP_URL, profileDir, port, startedAt: new Date(ts).toISOString(), events: [] };
const log = (...args) => {
  console.log(...args);
};

function psRendererMem(token) {
  const cmd = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${token}*' -and $_.CommandLine -match '--type=renderer' } | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($p) { "$($_.ProcessId) $([int]($p.PrivateMemorySize64/1MB))" } }`;
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', timeout: 10000 });
    const rows = out
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [pid, mb] = line.trim().split(/\s+/);
        return { pid: Number(pid), mb: Number(mb) };
      });
    return rows;
  } catch (err) {
    return [{ error: String(err?.message || err) }];
  }
}

async function waitCdp(p) {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${p}/json/version`);
      if (res.ok) return await res.json();
    } catch {
      /* retry */
    }
    await sleep(150);
  }
  throw new Error('CDP not ready');
}

function launchChrome(extraArgs = []) {
  fs.mkdirSync(profileDir, { recursive: true });
  const args = [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    '--remote-allow-origins=*',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--enable-precise-memory-info',
    '--window-size=1440,1000',
    ...extraArgs,
    'about:blank',
  ];
  log(`[chrome] launch port=${port} args=${JSON.stringify(args)}`);
  const child = spawn(CHROME, args, { stdio: 'ignore', windowsHide: false });
  summary.chromePid = child.pid;
  return child;
}

function killChromeTree(pid) {
  if (!pid) return;
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 });
  } catch {
    /* ignore */
  }
}

async function readPerf(page) {
  return page.evaluate(() => {
    const m = performance.memory;
    const lines = document.body.innerText.split(/\r?\n/);
    const interesting = lines.filter((l) =>
      /FPS|JS heap|DOM 节点|采样|长任务|帧间隔|心跳|错误|LCP|FCP|TTFB|CLS|INP|Web 性能/.test(l),
    );
    let perfEvents = null;
    try {
      perfEvents = window.__NUCLEUS_PERF__ ? window.__NUCLEUS_PERF__.getPerfEvents().length : null;
    } catch {
      /* ignore */
    }
    let raw = null;
    try {
      raw = window.__NUCLEUS_PERF__ ? window.__NUCLEUS_PERF__.exportPerfJson() : null;
    } catch {
      /* ignore */
    }
    return {
      title: document.title,
      url: location.href,
      visibility: document.visibilityState,
      perfApi: typeof window.__NUCLEUS_PERF__,
      perfEvents,
      rawPerfJsonLength: raw ? raw.length : 0,
      rawPerfJson: raw,
      memoryUsedMiB: m ? Math.round(m.usedJSHeapSize / 1048576) : null,
      memoryTotalMiB: m ? Math.round(m.totalJSHeapSize / 1048576) : null,
      memoryLimitMiB: m ? Math.round(m.jsHeapSizeLimit / 1048576) : null,
      domNodes: document.querySelectorAll('*').length,
      panelHasPerf: document.body.innerText.includes('Web 性能'),
      panelLines: interesting.slice(0, 40),
    };
  });
}

async function exportIncident(page, label) {
  const file = path.join(OUT, `${tag}-${label}.json`);
  try {
    await page.getByRole('tab', { name: '事件' }).click({ timeout: 3000 });
    await page.getByRole('button', { name: '下载', exact: true }).waitFor({ timeout: 3000 });
    await sleep(250);
    const downloadPromise = page.waitForEvent('download', { timeout: 6000 });
    await page.getByRole('button', { name: '下载', exact: true }).click();
    const download = await downloadPromise;
    await download.saveAs(file);
    await page.getByRole('tab', { name: '性能' }).click({ timeout: 3000 });
    log(`[incident] downloaded -> ${file}`);
    return file;
  } catch (err) {
    log(`[incident] download failed: ${err?.message || err}`);
    try {
      await page.getByRole('tab', { name: '性能' }).click({ timeout: 1000 });
    } catch {
      /* ignore */
    }
    return null;
  }
}

async function screenshot(page, label) {
  const file = path.join(OUT, `${tag}-${label}.png`);
  try {
    await page.screenshot({ path: file, fullPage: false, timeout: 5000 });
    log(`[shot] ${file}`);
    return file;
  } catch (err) {
    log(`[shot] failed (${label}): ${err?.message || err}`);
    return null;
  }
}

async function run() {
  const extra =
    LAYER === 'A'
      ? [`--js-flags=--max-old-space-size=${process.env.JS_HEAP_MB || '128'}`]
      : [];
  const chrome = launchChrome(extra);
  let browser = null;
  let monitor = null;
  let monitorLines = [];
  const crashPromise = { resolve: null };
  let crashed = false;
  try {
    const version = await waitCdp(port);
    log(`[cdp] connected ${version.Browser}`);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const context = browser.contexts()[0];
    const pages = context.pages();
    const page = pages[0] || (await context.newPage());
    page.on('crash', () => {
      crashed = true;
      log('[page] CRASH event');
      crashPromise.resolve?.();
    });
    page.on('pageerror', (e) => log('[pageerror]', String(e).slice(0, 200)));

    await page.goto(`${APP_URL}/?perf=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await sleep(3000);
    const baseline = await readPerf(page);
    summary.baseline = baseline;
    const baseMem = LAYER === 'B' ? psRendererMem(tag) : [];
    summary.baselineRenderer = baseMem;
    log('[baseline]', JSON.stringify({ ...baseline, rawPerfJson: undefined, rawPerfJsonLength: baseline.rawPerfJsonLength }));
    log('[baseline renderer mem]', JSON.stringify(baseMem));
    summary.baselineShot = await screenshot(page, 'baseline');
    summary.baselineIncident = await exportIncident(page, 'baseline');

    if (LAYER === 'B') {
      const maxBase = Math.max(120, ...baseMem.filter((r) => r.mb).map((r) => r.mb));
      const limit = Number(process.env.KILL_MB || Math.round(maxBase + 90));
      summary.killMb = limit;
      monitor = spawn(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', MONITOR, '-ProfileDir', profileDir, '-LimitMB', String(limit), '-IntervalMs', '250'],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      monitor.stdout.on('data', (d) => {
        const s = d.toString().trim();
        if (s) {
          monitorLines.push(s);
          log('[monitor]', s);
        }
      });
      monitor.stderr.on('data', (d) => log('[monitor:err]', d.toString().trim()));
    }

    // 内存压力：分片分配 JS 对象，让主线保持可采样，同时 renderer 私有内存 / JS heap 持续上涨
    const chunkSize = Number(process.env.CHUNK || '30000');
    const intervalMs = Number(process.env.INTERVAL_MS || '300');
    await page.evaluate(
      ({ chunkSize, intervalMs }) => {
        window.__lowmemHold = [];
        window.__lowmemAllocated = 0;
        window.__lowmemTimer = setInterval(() => {
          const arr = [];
          for (let i = 0; i < chunkSize; i++) {
            arr.push({ i, pad: 'lowmem-' + i + '-' + 'abcdefghijklmnopqrstuvwxyz0123456789' });
          }
          window.__lowmemHold.push(arr);
          window.__lowmemAllocated += chunkSize;
        }, intervalMs);
      },
      { chunkSize, intervalMs },
    );

    let pressureCaptured = false;
    const deadline = Date.now() + 25000;
    while (!crashed && Date.now() < deadline) {
      await sleep(350);
      if (crashed) break;
      let state = null;
      try {
        state = await readPerf(page);
      } catch (err) {
        log('[poll] readPerf failed:', String(err?.message || err).slice(0, 160));
      }
      if (state) {
        const mem = LAYER === 'B' ? psRendererMem(tag) : [];
        const alloc = await page.evaluate(() => window.__lowmemAllocated || 0).catch(() => null);
        log(
          '[poll]',
          JSON.stringify({
            heapUsed: state.memoryUsedMiB,
            heapTotal: state.memoryTotalMiB,
            heapLimit: state.memoryLimitMiB,
            dom: state.domNodes,
            events: state.perfEvents,
            alloc,
            renderer: mem,
          }),
        );
        const pressureDelta = Number(process.env.PRESSURE_DELTA_MB || '20');
        if (!pressureCaptured && state.memoryUsedMiB != null && baseline.memoryUsedMiB != null && state.memoryUsedMiB >= baseline.memoryUsedMiB + pressureDelta) {
          pressureCaptured = true;
          summary.pressure = { ...state, rawPerfJson: undefined, renderer: mem, alloc };
          log('[pressure] captured', JSON.stringify({ heapUsed: state.memoryUsedMiB, dom: state.domNodes, alloc, renderer: mem }));
          summary.pressureShot = await screenshot(page, 'pressure');
          summary.pressureIncident = await exportIncident(page, 'pressure');
        }
      }
    }

    summary.crashed = crashed;
    summary.monitorLines = monitorLines;
    if (crashed) {
      log('[result] page crashed (renderer died)');
    } else {
      // 可能 page 还活着但分配抛错/停下：探测状态
      try {
        const final = await readPerf(page);
        summary.final = { ...final, rawPerfJson: undefined };
        log('[result] page alive', JSON.stringify({ used: final.memoryUsedMiB, alloc: await page.evaluate(() => window.__lowmemAllocated) }));
      } catch (err) {
        log('[result] page unreadable:', String(err?.message || err).slice(0, 160));
      }
    }
    // 崩溃后尝试截图 / 探活
    try {
      await page.screenshot({ path: path.join(OUT, `${tag}-after.png`), timeout: 3000 });
      log('[shot] after crash succeeded');
    } catch (err) {
      log('[shot] after crash failed (expected for crashed renderer):', String(err?.message || err).slice(0, 120));
    }
    try {
      const after = await page.evaluate(() => document.title);
      log('[after] title=', after);
    } catch (err) {
      log('[after] evaluate failed:', String(err?.message || err).slice(0, 120));
    }
  } finally {
    summary.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(OUT, `${tag}-summary.json`), JSON.stringify(summary, null, 2));
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
    try {
      monitor?.kill();
    } catch {
      /* ignore */
    }
    killChromeTree(chrome.pid);
    await sleep(500);
    log(`[done] summary -> ${path.join(OUT, `${tag}-summary.json`)}`);
  }
}

run().catch((err) => {
  console.error('[fatal]', err);
  process.exitCode = 1;
});
