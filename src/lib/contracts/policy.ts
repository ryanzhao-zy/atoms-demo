// v1.0 锁定的策略与常量（ADR-002 §3.7）
export const CONTRACT_VERSION = 1;
// v1.1.3：构建自检新增「几何对齐」护栏——叠层位移须含列间距、禁 `width:100vw` 铺叠层（含滚动条宽 ~17–19px 致横向错位）
// v1.1.2：迭代链路新增 Mike 诉求提炼（refine，含糊反馈 → 具体指令，原话+提炼一并喂给 Editor）；
//        意图路由把现象 / 吐槽式反馈视为隐含 edit 诉求；Builder 契约补布局对齐规则（同容器 flex/grid、禁大面积 fixed 定位）
// v1.1.1：构建契约明确「指定 React / Vue 等框架时必须走路线 A（禁 CDN 单 HTML 壳）」，静态重试回灌附按错误码的修复指引
export const PROMPT_VERSION = 'v1.1.2';

export const AGENT_POLICY = {
  maxRolesPerRun: 4,
  staticRetriesPerVersion: 1,
  healsPerVersion: 1, // 熔断，硬上限
  probeWindowMs: 2500,
  probeWaitTimeoutMs: 15_000, // 服务端等待客户端探测回报的上限
  planTtlMs: 7 * 24 * 3600 * 1000, // awaiting_approval 有效期 7 天
  staleRunTimeoutMs: 10 * 60 * 1000, // 非终态超过 10 分钟由 reaper 收口为 INTERRUPTED
} as const;

export function llmTimeoutMs(): number {
  const n = Number(process.env.LLM_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 180_000;
}

export function llmMaxOutputTokens(): number {
  const n = Number(process.env.LLM_MAX_OUTPUT_TOKENS);
  return Number.isFinite(n) && n > 0 ? n : 8192;
}

export function dailyQuotaLimit(): number {
  const n = Number(process.env.DAILY_GENERATION_QUOTA);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 20;
}

export const NON_TERMINAL_STATUSES = ['planning', 'awaiting_approval', 'building', 'verifying', 'healing'] as const;
