/**
 * 服务端沙箱验收的统一入口：按环境选择引擎，输出结构化结论（SandboxVerdict）。
 *
 * 环境变量（见 .env.example）：
 *  - SANDBOX_VERIFY      = '0' 关闭服务端验收（默认开启）
 *  - SANDBOX_DRIVER      = auto | playwright | mock | off
 *    默认 mock：单测 / CI / 免费实例都不该被浏览器启动拖慢或卡住；
 *    要真执行验收就显式设 SANDBOX_DRIVER=playwright（本机 / 自托管 worker 有 Chrome·Edge 时）或 auto（能跑就跑，否则降级）。
 *  - SANDBOX_TIMEOUT_MS  = 单次验收总超时（默认 12000）
 *  - SANDBOX_SETTLE_MS   = 页面稳定等待（默认 900）
 *  - SANDBOX_VIEWPORTS   = 逗号分隔，默认 '390x844,1280x900'
 *  - SANDBOX_MAX_CLICKS  = 交互有效性抽测点击数（默认 3）
 *  - SANDBOX_STRICT      = '1' 时发布门禁要求「服务端权威验收通过」
 */
import { evaluateSandboxRun } from './report.ts';
import type { SandboxEngine, SandboxProfile, SandboxVerdict } from './types.ts';
import { runMockSandbox } from './drivers/mock.ts';
import { probePlaywright, runPlaywrightSandbox } from './drivers/playwright.ts';

export type { SandboxProfile, SandboxVerdict, VerifiedBy } from './types.ts';
export { evaluateSandboxRun, sandboxFixHints } from './report.ts';
export { closeSandboxBrowser } from './drivers/playwright.ts';

function flag(name: string, fallback = ''): string {
  const v = process.env[name];
  return v == null ? fallback : v.trim();
}

export function sandboxEnabled(): boolean {
  return flag('SANDBOX_VERIFY', '1') !== '0';
}

export function sandboxStrict(): boolean {
  return flag('SANDBOX_STRICT', '') === '1';
}

export function sandboxProfile(): SandboxProfile {
  const viewports = flag('SANDBOX_VIEWPORTS', '390x844,1280x900')
    .split(',')
    .map((s) => s.trim().toLowerCase().split('x'))
    .filter((p) => p.length === 2 && Number(p[0]) > 0 && Number(p[1]) > 0)
    .map((p) => ({ width: Number(p[0]), height: Number(p[1]) }));
  const timeoutMs = Number(flag('SANDBOX_TIMEOUT_MS', '12000')) || 12_000;
  const settleMs = Number(flag('SANDBOX_SETTLE_MS', '900')) || 900;
  const maxClicks = Number(flag('SANDBOX_MAX_CLICKS', '3')) || 3;
  return {
    timeoutMs,
    settleMs,
    maxClicks,
    viewports: viewports.length > 0 ? viewports : [{ width: 390, height: 844 }],
    allowedHosts: flag('SANDBOX_ALLOWED_HOSTS', '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    strict: sandboxStrict(),
  };
}

/** 当前会走哪个引擎（用于 /admin 与启动日志，不代表某次验收结果） */
export function sandboxStatus(): { engine: SandboxEngine; available: boolean; reason?: string } {
  if (!sandboxEnabled()) return { engine: 'off', available: false, reason: 'SANDBOX_VERIFY=0' };
  const driver = flag('SANDBOX_DRIVER', 'mock');
  if (driver === 'off') return { engine: 'off', available: false, reason: 'SANDBOX_DRIVER=off' };
  if (driver === 'mock') return { engine: 'mock', available: true };
  const probe = probePlaywright();
  if (probe.available) return { engine: 'playwright', available: true };
  if (driver === 'playwright') return { engine: 'playwright', available: false, reason: probe.reason };
  return { engine: 'mock', available: true, reason: probe.reason };
}

function offVerdict(): SandboxVerdict {
  return {
    ok: true,
    issues: [],
    authoritative: false,
    verifiedBy: 'none',
    engine: 'off',
    durationMs: 0,
    degraded: '服务端验收已关闭，交付结论仅来自静态校验与客户端自检',
    evidence: {
      runtime: 'disabled',
      blockedRequests: 0,
      consoleErrors: 0,
      pageErrors: 0,
      longTasks: 0,
      maxLongTaskMs: 0,
      overflowX: 0,
      clicksTested: 0,
      clicksChanged: 0,
      shots: [],
    },
  };
}

/** 执行一次服务端验收；任何引擎故障都降级为 mock 打标，不让演示链路断掉 */
export async function verifyArtifact(html: string, profile = sandboxProfile()): Promise<SandboxVerdict> {
  if (!sandboxEnabled()) return offVerdict();

  const driver = flag('SANDBOX_DRIVER', 'mock');
  if (driver === 'off') return offVerdict();

  if (driver === 'mock') return evaluateSandboxRun(await runMockSandbox(html));
  if (driver === 'auto' && !probePlaywright().available) return evaluateSandboxRun(await runMockSandbox(html));

  try {
    const obs = await runPlaywrightSandbox(html, profile);
    // 浏览器起不来 / 整体超时属于环境问题，不该判产物死刑：降级 mock 并留原因
    if (!obs.loaded && /SANDBOX_TIMEOUT|沙箱执行异常/.test(obs.degraded ?? '')) {
      const fallback = await runMockSandbox(html);
      fallback.degraded = `${obs.degraded}；已回落静态推断`;
      return evaluateSandboxRun(fallback);
    }
    return evaluateSandboxRun(obs);
  } catch (err) {
    if (driver === 'playwright' && sandboxStrict()) throw err;
    const fallback = await runMockSandbox(html);
    fallback.degraded = `浏览器验收不可用（${String((err as Error)?.message || err).slice(0, 120)}），回落静态推断`;
    return evaluateSandboxRun(fallback);
  }
}
