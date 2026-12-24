/**
 * 服务端沙箱验收的数据契约（与执行引擎无关）。
 * 目标：把「产物到底跑不跑得起来」的判定从浏览器自我声明，改成服务端独立执行 + 留证。
 *
 * 三个引擎档位（见 src/lib/sandbox/index.ts）：
 *  - playwright：浏览器级真执行（本机 / 自托管 worker；无头 Chrome·Edge，拦截全部外部请求）
 *  - mock：无浏览器环境下的确定性静态推断，**永不作为权威结论**（evidence.authoritative = false）
 *  - off：关闭服务端验收，沿用客户端 iframe 自检
 */
import type { VerifyIssue } from '../types.ts';

export type SandboxEngine = 'playwright' | 'mock' | 'off';

/** 验收结论的来源，写进版本元数据与 UI 徽标 */
export type VerifiedBy = 'server' | 'client' | 'mock' | 'none';

export interface SandboxProfile {
  /** 单次验收总超时（毫秒），含启动浏览器 */
  timeoutMs: number;
  /** 页面加载后的稳定等待窗口（毫秒） */
  settleMs: number;
  /** 依次测试的视口 */
  viewports: { width: number; height: number }[];
  /** 最多主动点击多少个交互控件来验证「点了有反应」 */
  maxClicks: number;
  /** 允许访问的外部主机（默认空 = 任何非内联资源的外链都算违规） */
  allowedHosts: string[];
  /** 是否要求必须真跑（否则 mock 也接受）；用于发布门禁的严格档 */
  strict: boolean;
}

/** 一次沙箱执行的原始观测（driver 只负责采集，不做结论） */
export interface SandboxObservation {
  engine: SandboxEngine;
  /** 引擎版本 / 浏览器渠道等，仅摘要，不含敏感信息 */
  runtime: string;
  /** 降级原因（例如「本机未找到 Chrome」→ 回落 mock） */
  degraded?: string;
  durationMs: number;
  /** 页面是否成功加载（未抛致命错误） */
  loaded: boolean;
  /** 控制台与异常记录 */
  consoleErrors: string[];
  pageErrors: string[];
  /** 被沙箱拦下的外部请求（出站尝试） */
  blockedRequests: string[];
  /** 长任务（>50ms）数量与最长时长，用于识别死循环 / 卡死 */
  longTasks: { count: number; maxMs: number };
  /** 每个视口的断言结果 */
  viewports: {
    width: number;
    height: number;
    /** 文档横向溢出像素（>0 即出现水平滚动条） */
    overflowX: number;
    /** 可见交互控件数 */
    buttons: number;
    inputs: number;
    /** 点击测试：有几次点击造成可观测的 DOM 变化 */
    clicksTested: number;
    clicksChanged: number;
    /** 文本内容长度，用于识别空壳 */
    textLength: number;
    /** 截图字节数与 SHA-1 前 12 位（证据摘要，不落原图） */
    shotBytes: number;
    shotHash: string;
  }[];
}

export interface SandboxVerdict {
  ok: boolean;
  issues: VerifyIssue[];
  /** 是否可作为交付验收的权威结论（mock 引擎恒为 false） */
  authoritative: boolean;
  verifiedBy: VerifiedBy;
  engine: SandboxEngine;
  durationMs: number;
  degraded?: string;
  /** 写库的证据摘要 */
  evidence: {
    runtime: string;
    blockedRequests: number;
    consoleErrors: number;
    pageErrors: number;
    longTasks: number;
    maxLongTaskMs: number;
    overflowX: number;
    clicksTested: number;
    clicksChanged: number;
    shots: { width: number; height: number; hash: string; bytes: number }[];
  };
}
