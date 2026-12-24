/**
 * playwright 引擎：浏览器级真执行验收。
 * 隔离手段（无容器环境下能做到的强度）：
 *  - 全新 context / 无 cookie / 无 storage 持久化，产物只通过 setContent 注入内存文档（不落盘、不给同源能力）
 *  - 用 page.route 通配拦截所有外部请求（仅放行 data: / blob: / about:），把尝试记录成出站违规证据
 *  - 总超时硬保护 + 用完即关；单个共享 browser 进程减少开销（空闲 30s 自动退出）
 * 注意：这是**浏览器级**隔离，不是进程/内核级（要 gVisor/Firecracker 得上容器，见 ADR-006 的边界说明）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Browser as PWBrowser } from 'playwright-core';
import type { SandboxObservation, SandboxProfile } from '../types.ts';

const BROWSER_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

function findExecutable(): string | null {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  return BROWSER_CANDIDATES.find((p) => fs.existsSync(p)) ?? null;
}

let shared: { browser: PWBrowser; idle: ReturnType<typeof setTimeout> } | null = null;
const IDLE_MS = 30_000;

async function getBrowser(executablePath: string, forceNoSandbox: boolean): Promise<PWBrowser> {
  if (!shared) {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      // CI 容器里以 root 运行时必须 --no-sandbox（记录进 runtime，便于审计识别隔离降级）
      args: forceNoSandbox ? ['--no-sandbox', '--disable-dev-shm-usage'] : ['--disable-dev-shm-usage'],
    });
    shared = { browser, idle: setTimeout(() => void closeSandboxBrowser(), IDLE_MS) };
    shared.idle.unref?.();
  }
  clearTimeout(shared.idle);
  shared.idle = setTimeout(() => void closeSandboxBrowser(), IDLE_MS);
  shared.idle.unref?.();
  return shared.browser;
}

export async function closeSandboxBrowser(): Promise<void> {
  if (!shared) return;
  const { browser, idle } = shared;
  shared = null;
  clearTimeout(idle);
  await browser.close().catch(() => {});
}

function hash(buffer: Buffer): string {
  return crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 12);
}

export interface PlaywrightAvailability {
  available: boolean;
  reason?: string;
  executablePath?: string;
}

export function probePlaywright(): PlaywrightAvailability {
  const executablePath = findExecutable();
  if (!executablePath) return { available: false, reason: '未找到本机 Chrome/Edge（可设 CHROME_PATH）' };
  return { available: true, executablePath };
}

export async function runPlaywrightSandbox(html: string, profile: SandboxProfile): Promise<SandboxObservation> {
  const started = Date.now();
  const executable = findExecutable();
  if (!executable) throw new Error('未找到本机 Chrome/Edge');

  const noSandbox = process.env.CI === 'true' || process.env.PLAYWRIGHT_CHROMIUM_NO_SANDBOX === '1';
  const browser = await getBrowser(executable, noSandbox);
  const blocked = new Set<string>();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  let timedOut = false;

  const guard = new Promise<never>((_, reject) => {
    const t = setTimeout(
      () => {
        timedOut = true;
        reject(new Error('SANDBOX_TIMEOUT'));
      },
      Math.max(1500, profile.timeoutMs),
    );
    t.unref?.();
  });

  const work = async () => {
    const viewports: SandboxObservation['viewports'] = [];
    let longCount = 0;
    let longMax = 0;

    for (const vp of profile.viewports) {
      const context = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, hasTouch: vp.width < 500 });
      // 只放行内联资源：任何外部 URL 一律 abort 并记为出站尝试
      await context.route('**/*', (route) => {
        const url = route.request().url();
        if (/^(data:|blob:|about:)/i.test(url)) return route.continue().catch(() => {});
        blocked.add(url.slice(0, 160));
        return route.abort().catch(() => {});
      });
      const page = await context.newPage();
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 400));
      });
      page.on('pageerror', (err) => pageErrors.push(String(err?.message || err).slice(0, 400)));

      let loaded = true;
      try {
        await page.setContent(html, { waitUntil: 'load', timeout: Math.max(1000, profile.settleMs * 3) });
      } catch {
        loaded = false;
      }
      await page.waitForTimeout(profile.settleMs).catch(() => {});

      interface PageMeasure {
        overflowX: number;
        buttons: number;
        inputs: number;
        clicksTested: number;
        clicksChanged: number;
        textLength: number;
        longTasks: { count: number; max: number };
        error?: string;
      }
      const measured = (await page
        .evaluate(
          (opts: { settle: number; maxClicks: number }) => {
            const de = document.documentElement;
            const longTasks = { count: 0, max: 0 };
            try {
              const po = new PerformanceObserver((list) => {
                for (const e of list.getEntries()) {
                  longTasks.count += 1;
                  longTasks.max = Math.max(longTasks.max, Math.round(e.duration));
                }
              });
              po.observe({ entryTypes: ['longtask'] });
            } catch {
              /* 不支持 longtask 的浏览器跳过 */
            }
            return new Promise((resolve) => {
              setTimeout(async () => {
                try {
                  const scrollW = de.scrollWidth;
                  const overflowX = Math.max(0, scrollW - de.clientWidth);
                  const clickables = Array.from(
                    document.querySelectorAll('button,[role="button"],input,select,textarea'),
                  )
                    .filter((el) => {
                      const r = el.getBoundingClientRect();
                      const cs = getComputedStyle(el);
                      return r.width > 2 && r.height > 2 && cs.display !== 'none' && cs.visibility !== 'hidden';
                    })
                    .slice(0, opts.maxClicks) as HTMLElement[];
                  let tested = 0;
                  let changed = 0;
                  for (const el of clickables) {
                    const before = document.body.innerHTML.length + (document.body.textContent || '').length;
                    tested += 1;
                    try {
                      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
                        el.value = `${el.value}·`;
                        el.dispatchEvent(new Event('input', { bubbles: true }));
                      } else {
                        el.click();
                      }
                    } catch {
                      /* 忽略单点异常，继续判定 */
                    }
                    await new Promise((r) => setTimeout(r, 120));
                    const after = document.body.innerHTML.length + (document.body.textContent || '').length;
                    if (after !== before) changed += 1;
                  }
                  resolve({
                    overflowX,
                    buttons: document.querySelectorAll('button').length,
                    inputs: document.querySelectorAll('input,select,textarea').length,
                    clicksTested: tested,
                    clicksChanged: changed,
                    textLength: (document.body?.textContent || '').replace(/\s+/g, ' ').trim().length,
                    longTasks,
                  });
                } catch (err) {
                  resolve({
                    overflowX: 0,
                    buttons: 0,
                    inputs: 0,
                    clicksTested: 0,
                    clicksChanged: 0,
                    textLength: 0,
                    longTasks: { count: 0, max: 0 },
                    error: String((err as Error)?.message || err),
                  });
                }
              }, opts.settle);
            });
          },
          { settle: profile.settleMs, maxClicks: profile.maxClicks },
        )
        .catch(() => null)) as PageMeasure | null;

      const shot = loaded ? await page.screenshot({ fullPage: false }).catch(() => null) : null;
      const shotBuffer = shot ? Buffer.from(shot) : Buffer.alloc(0);

      longCount += measured?.longTasks?.count ?? 0;
      longMax = Math.max(longMax, measured?.longTasks?.max ?? 0);

      viewports.push({
        width: vp.width,
        height: vp.height,
        overflowX: measured?.overflowX ?? 0,
        buttons: measured?.buttons ?? 0,
        inputs: measured?.inputs ?? 0,
        clicksTested: measured?.clicksTested ?? 0,
        clicksChanged: measured?.clicksChanged ?? 0,
        textLength: measured?.textLength ?? 0,
        shotBytes: shotBuffer.length,
        shotHash: shotBuffer.length ? hash(shotBuffer) : '',
      });

      await context.close().catch(() => {});
    }

    return { viewports, longCount, longMax };
  };

  try {
    const result = (await Promise.race([work(), guard])) as Awaited<ReturnType<typeof work>>;
    return {
      engine: 'playwright',
      runtime: `chromium${noSandbox ? ' (--no-sandbox)' : ''}`,
      degraded: timedOut ? '验收超时，结论不完整' : undefined,
      durationMs: Date.now() - started,
      loaded: !timedOut,
      consoleErrors: [...new Set(consoleErrors)].slice(0, 8),
      pageErrors: [...new Set(pageErrors)].slice(0, 8),
      blockedRequests: [...blocked].slice(0, 10),
      longTasks: { count: result.longCount, maxMs: result.longMax },
      viewports: result.viewports,
    };
  } catch (err) {
    return {
      engine: 'playwright',
      runtime: `chromium${noSandbox ? ' (--no-sandbox)' : ''}`,
      degraded: timedOut ? 'SANDBOX_TIMEOUT' : `沙箱执行异常：${String((err as Error)?.message || err).slice(0, 160)}`,
      durationMs: Date.now() - started,
      loaded: false,
      consoleErrors: [],
      pageErrors: [],
      blockedRequests: [...blocked].slice(0, 10),
      longTasks: { count: 0, maxMs: 0 },
      viewports: [],
    };
  }
}
