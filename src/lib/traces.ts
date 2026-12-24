import type { ProjectTraceSummary, RunDTO, RunKind } from './types.ts';

/**
 * 运行链路摘要（traceId = runId）：把同一 runId 下的 runs 行聚合成一条链路，
 * 供项目详情页 / 项目列表展示 traceId 入口（复制、跳 /debug?trace=）。
 * 纯函数，Node 可测。
 */
const KIND_ORDER: readonly RunKind[] = [
  'triage',
  'plan',
  'build',
  'edit',
  'heal',
  'validate',
  'probe',
  'retry',
  'intent',
  'chat',
];

export const TRACE_KIND_LABELS: Record<RunKind, string> = {
  triage: '分诊',
  plan: '规划',
  build: '构建',
  edit: '迭代',
  heal: '修复',
  validate: '校验',
  probe: '探测',
  retry: '重试',
  verify: '后端沙箱验收',
  intent: '意图判断',
  chat: '项目问答',
  refine: '诉求提炼',
};

/** 一次用户动作的短标签（按出现的 kind 推断主动作） */
export function traceActionLabel(kinds: readonly RunKind[]): string {
  if (kinds.includes('triage')) return '创建 / 规划';
  if (kinds.includes('edit')) return '对话迭代';
  if (kinds.includes('chat')) return '项目问答';
  if (kinds.includes('heal')) return '修复';
  if (kinds.includes('build')) return '构建';
  if (kinds.includes('plan')) return '规划 / 重规划';
  return '探测 / 校验';
}

/** 把 runs（可来自任意顺序）按 runId 聚合，按开始时间倒序返回最近 limit 条链路 */
export function summarizeProjectTraces(runs: readonly RunDTO[], limit = 20): ProjectTraceSummary[] {
  const byRun = new Map<string, { startedAt: number; endedAt: number; calls: number; kinds: Set<RunKind> }>();
  for (const run of runs) {
    if (!run.runId) continue;
    let entry = byRun.get(run.runId);
    if (!entry) {
      entry = { startedAt: run.createdAt, endedAt: run.createdAt, calls: 0, kinds: new Set<RunKind>() };
      byRun.set(run.runId, entry);
    }
    entry.startedAt = Math.min(entry.startedAt, run.createdAt);
    entry.endedAt = Math.max(entry.endedAt, run.createdAt);
    entry.calls += 1;
    entry.kinds.add(run.kind);
  }
  const max = Math.max(0, Math.trunc(limit));
  return [...byRun.entries()]
    .map(([runId, entry]) => ({
      runId,
      startedAt: entry.startedAt,
      endedAt: entry.endedAt,
      calls: entry.calls,
      kinds: KIND_ORDER.filter((kind) => entry.kinds.has(kind)),
    }))
    .sort((a, b) => b.startedAt - a.startedAt || b.endedAt - a.endedAt || a.runId.localeCompare(b.runId))
    .slice(0, max);
}
