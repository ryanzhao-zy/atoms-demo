/**
 * mock 引擎：在没有浏览器（或 CI 未装 Chrome）时给出**确定性、同构**的验收观测。
 * 它只做静态推断，不做真执行，因此 evaluateSandboxRun 会把 authoritative 判为 false，
 * 结论只能作为「未后端验收」的降级打标，不会让版本变成服务端已验收。
 */
import type { SandboxEngine, SandboxObservation } from '../types.ts';

const EXTERNAL_URL = /(?:src|href)\s*=\s*["'](?:https?:)?\/\/[^"']+/gi;
const INFINITE_LOOP = /while\s*\(\s*true\s*\)|for\s*\(\s*;\s*;\s*\)/i;

function countTag(html: string, re: RegExp): number {
  return (html.match(re) ?? []).length;
}

export async function runMockSandbox(html: string): Promise<SandboxObservation> {
  const started = Date.now();
  const engine: SandboxEngine = 'mock';
  const external = [...new Set((html.match(EXTERNAL_URL) ?? []).map((s) => s.replace(/\s+/g, ' ').slice(0, 120)))];
  const hasBody = /<body[\s>]/i.test(html);
  const hasScript = /<script[\s>]/i.test(html);
  const text = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const buttons = countTag(html, /<button\b/gi);
  const inputs = countTag(html, /<(input|select|textarea)\b/gi);
  const hangRisk = INFINITE_LOOP.test(html);

  return {
    engine,
    runtime: 'static-inference',
    degraded: '未找到可用浏览器引擎，已回落到静态推断（结论不作为服务端验收依据）',
    durationMs: Date.now() - started,
    loaded: hasBody && hasScript,
    consoleErrors: [],
    pageErrors: hasBody ? [] : ['文档缺少 <body>'],
    blockedRequests: external,
    longTasks: hangRisk ? { count: 1, maxMs: 2400 } : { count: 0, maxMs: 0 },
    viewports: [
      {
        width: 390,
        height: 844,
        overflowX: 0,
        buttons,
        inputs,
        clicksTested: 0,
        clicksChanged: 0,
        textLength: text.length,
        shotBytes: 0,
        shotHash: '',
      },
      {
        width: 1280,
        height: 900,
        overflowX: 0,
        buttons,
        inputs,
        clicksTested: 0,
        clicksChanged: 0,
        textLength: text.length,
        shotBytes: 0,
        shotHash: '',
      },
    ],
  };
}
