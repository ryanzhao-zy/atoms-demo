/**
 * 沙箱观测 → 验收结论（纯函数，无浏览器依赖，可单测）。
 * 判定原则与静态校验一致：只用确定性信号，blocker 才拦交付，可疑但不确定的给 warning。
 */
import type { VerifyIssue } from '../types.ts';
import type { SandboxObservation, SandboxVerdict } from './types.ts';

const OVERFLOW_TOLERANCE_PX = 2;
const LONG_TASK_WARN_MS = 200;
const BLANK_TEXT_LENGTH = 24;

/** 按错误码给模型的修复指引（与 verify.ts 的 ISSUE_FIX_HINTS 同一风格，独立命名空间避免耦合） */
const SANDBOX_FIX_HINTS: Record<string, string> = {
  SANDBOX_LOAD_FAILED:
    '文档在隔离环境里加载失败或超时：检查入口脚本是否有顶层异常、是否依赖外部资源、是否有同步死循环；确保首屏能在超时内渲染出内容。',
  SANDBOX_PAGE_ERROR:
    '按 pageerror 的堆栈定位未捕获异常（常见：未定义变量、DOM 未就绪就取元素、null 元素绑定事件、localStorage 未包 try/catch）。',
  EGRESS_ATTEMPT:
    '沙箱禁止任何外部请求：删除 http(s):// 资源、CDN 脚本、远程字体与图片，改为内联 SVG / emoji / 系统字体；数据只写 localStorage。',
  LAYOUT_OVERFLOW:
    '出现横向溢出：外层容器加 max-width:100%，flex/grid 子项加 min-width:0，固定宽度改百分比或 clamp()，长文本加 overflow-wrap:anywhere。',
  NO_INTERACTION_EFFECT:
    '点击控件后 DOM 没有任何变化，说明事件没绑上或被拦截：确认脚本在 DOMContentLoaded 之后绑定、选择器命中的是真实存在的元素、处理函数确实修改了状态并重渲染。',
  SANDBOX_HANG:
    '存在长任务 / 疑似死循环：给循环加退出条件与上限，把重活拆到 requestAnimationFrame 或事件回调里，避免在渲染路径上做无界计算。',
};

export function sandboxFixHints(issues: VerifyIssue[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const issue of issues) {
    if (issue.severity !== 'blocker' || seen.has(issue.code)) continue;
    const hint = SANDBOX_FIX_HINTS[issue.code];
    if (!hint) continue;
    seen.add(issue.code);
    lines.push(`- [${issue.code}] ${hint}`);
  }
  return lines.length > 0 ? `\n沙箱验收修复指引：\n${lines.join('\n')}` : '';
}

export function evaluateSandboxRun(obs: SandboxObservation): SandboxVerdict {
  const issues: VerifyIssue[] = [];
  const vps = obs.viewports ?? [];

  if (!obs.loaded) {
    issues.push({
      code: 'SANDBOX_LOAD_FAILED',
      severity: 'blocker',
      message: `产物在沙箱中未完成加载（引擎 ${obs.engine}，耗时 ${Math.round(obs.durationMs)}ms）`,
    });
  }

  for (const message of obs.pageErrors ?? []) {
    issues.push({ code: 'SANDBOX_PAGE_ERROR', severity: 'blocker', message: message.slice(0, 300) });
  }
  const consoleErrors = (obs.consoleErrors ?? []).filter((m) => !/ResizeObserver loop/i.test(m));
  if (consoleErrors.length > 0) {
    issues.push({
      code: 'SANDBOX_CONSOLE_ERROR',
      severity: 'warning',
      message: `控制台报错 ${consoleErrors.length} 条：${consoleErrors[0]!.slice(0, 200)}`,
    });
  }

  if ((obs.blockedRequests?.length ?? 0) > 0) {
    issues.push({
      code: 'EGRESS_ATTEMPT',
      severity: 'blocker',
      message: `尝试加载 ${obs.blockedRequests.length} 个外部资源（已被沙箱拦截）：${obs.blockedRequests.slice(0, 3).join(' , ').slice(0, 240)}`,
    });
  }

  const overflowX = vps.reduce((max, v) => Math.max(max, v.overflowX || 0), 0);
  if (overflowX > OVERFLOW_TOLERANCE_PX) {
    issues.push({
      code: 'LAYOUT_OVERFLOW',
      severity: 'blocker',
      message: `页面横向溢出 ${Math.round(overflowX)}px（最窄视口 ${Math.min(...vps.map((v) => v.width)) || '—'}px）`,
    });
  }

  const maxLongTask = obs.longTasks?.maxMs ?? 0;
  if (obs.longTasks && maxLongTask >= LONG_TASK_WARN_MS) {
    issues.push({
      code: 'SANDBOX_HANG',
      severity: obs.longTasks.maxMs >= 2000 ? 'blocker' : 'warning',
      message: `存在 ${obs.longTasks.count} 个长任务，最长 ${Math.round(obs.longTasks.maxMs)}ms${maxLongTask >= 2000 ? '（疑似死循环）' : ''}`,
    });
  }

  const clicksTested = vps.reduce((n, v) => n + (v.clicksTested || 0), 0);
  const clicksChanged = vps.reduce((n, v) => n + (v.clicksChanged || 0), 0);
  // 点击反馈与渲染文本依赖真实 DOM，mock 引擎只读源码，不能据此判产物死刑
  if (obs.engine !== 'mock') {
    if (clicksTested >= 2 && clicksChanged === 0) {
      // 至少试过 2 个控件都没反应，才认定事件链断裂（单控件可能是提交型输入，不误杀）
      issues.push({
        code: 'NO_INTERACTION_EFFECT',
        severity: 'blocker',
        message: `点击了 ${clicksTested} 个控件，DOM 均无变化（事件未绑定或被拦截）`,
      });
    } else if (clicksTested > 0 && clicksChanged === 0) {
      issues.push({ code: 'NO_INTERACTION_EFFECT', severity: 'warning', message: '唯一试过的控件点击后无 DOM 变化' });
    } else if (clicksTested === 0 && vps.some((v) => v.buttons + v.inputs >= 1)) {
      issues.push({
        code: 'NO_INTERACTION_EFFECT',
        severity: 'warning',
        message: '未能在沙箱内完成点击验证（控件不可点或不可见）',
      });
    }

    if (vps.some((v) => v.textLength < BLANK_TEXT_LENGTH)) {
      issues.push({
        code: 'SANDBOX_BLANK_PAGE',
        severity: 'blocker',
        message: `某个视口下正文仅 ${Math.min(...vps.map((v) => v.textLength))} 字符，疑似空壳或未渲染`,
      });
    }
  }

  const blockers = issues.filter((i) => i.severity === 'blocker');
  const authoritative = obs.engine === 'playwright' && !obs.degraded;

  return {
    ok: blockers.length === 0,
    issues,
    authoritative,
    verifiedBy: obs.engine === 'off' ? 'none' : authoritative ? 'server' : 'mock',
    engine: obs.engine,
    durationMs: obs.durationMs,
    degraded: obs.degraded,
    evidence: {
      runtime: obs.runtime,
      blockedRequests: obs.blockedRequests?.length ?? 0,
      consoleErrors: consoleErrors.length,
      pageErrors: obs.pageErrors?.length ?? 0,
      longTasks: obs.longTasks?.count ?? 0,
      maxLongTaskMs: Math.round(obs.longTasks?.maxMs ?? 0),
      overflowX: Math.round(overflowX),
      clicksTested,
      clicksChanged,
      shots: vps.map((v) => ({ width: v.width, height: v.height, hash: v.shotHash, bytes: v.shotBytes })),
    },
  };
}
