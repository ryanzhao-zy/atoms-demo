import type { MessageDTO, PlanDTO, ProjectDTO, RunDTO, VersionMetaDTO, VersionKind } from '../types.ts';
import { PROMPT_VERSION } from '../contracts/policy.ts';
import { isDebugAgentKey } from './assemble.ts';
import type {
  DebugContextInput,
  DebugTraceResponse,
  DebugTraceSummary,
  TraceReplay,
  TraceSpan,
  TraceSpanArtifact,
} from './types.ts';

/**
 * Trace 调试视图构建（纯函数，Node 可测）：
 * - traceId = runId（一次用户动作：创建 / 批准 / 迭代 / 手动修复）；
 * - 把该 runId 下的 runs 行按时间展开成 span 列表，并聚合摘要；
 * - 对 LLM span，按记录引用（project / plan / version / message）重建当时输入，
 *   供前端带入调试台试跑；明确标注 reconstructed（不是当时快照）。
 */

export interface BuildDebugTraceInput {
  runId: string;
  project: ProjectDTO | null;
  runs: readonly RunDTO[];
  versions: readonly VersionMetaDTO[];
  messages: readonly MessageDTO[];
  plans: readonly PlanDTO[];
  /** versionId → HTML（用于 editor / healer 重建上下文） */
  versionHtml?: Record<string, string>;
  currentPromptVersion?: string;
}

function parseMeta(metaJson: string | null): { meta: Record<string, unknown> | null; parseError: boolean } {
  if (!metaJson) return { meta: null, parseError: false };
  try {
    const parsed = JSON.parse(metaJson) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { meta: parsed as Record<string, unknown>, parseError: false };
    }
    return { meta: null, parseError: true };
  } catch {
    return { meta: null, parseError: true };
  }
}

function latestBefore<T extends { createdAt: number }>(
  items: readonly T[],
  at: number,
  predicate?: (item: T) => boolean,
): T | null {
  let best: T | null = null;
  for (const item of items) {
    if (item.createdAt > at) continue;
    if (predicate && !predicate(item)) continue;
    if (!best || item.createdAt >= best.createdAt) best = item;
  }
  return best;
}

const ARTIFACT_VERSION_KIND: Partial<Record<RunDTO['kind'], VersionKind>> = {
  build: 'initial',
  edit: 'edit',
  heal: 'heal',
};

/** 关联产物：LLM 步骤结束后很短时间窗口内产生的 version / plan（用于展示「这次调用产出了什么」） */
function findArtifact(
  run: RunDTO,
  versions: readonly VersionMetaDTO[],
  plans: readonly PlanDTO[],
): TraceSpanArtifact | null {
  const from = run.createdAt - 500;
  const to = run.createdAt + 10_000;
  if (run.kind === 'plan') {
    const plan = plans
      .filter((p) => p.createdAt >= from && p.createdAt <= to)
      .sort((a, b) => a.createdAt - b.createdAt || a.version - b.version)[0];
    if (plan) return { label: `计划 v${plan.version} · ${plan.plan.title}` };
  }
  const wantKind = ARTIFACT_VERSION_KIND[run.kind];
  if (wantKind) {
    const version = versions
      .filter((v) => v.kind === wantKind && v.createdAt >= from && v.createdAt <= to)
      .sort((a, b) => a.number - b.number)[0];
    if (version) return { label: `v${version.number} · ${version.summary}`, versionId: version.id };
  }
  return null;
}

function buildReplay(
  run: RunDTO,
  project: ProjectDTO | null,
  versions: readonly VersionMetaDTO[],
  messages: readonly MessageDTO[],
  plans: readonly PlanDTO[],
  versionHtml: Record<string, string>,
  currentPromptVersion: string,
): { replay: TraceReplay | null; blockedReason: string | null } {
  const isLlmSpan = Boolean(run.model) && isDebugAgentKey(run.agent);
  if (!isLlmSpan) {
    return {
      replay: null,
      blockedReason: run.tool ? '工具 / 校验步骤为只读记录，不支持重放' : '非模型调用步骤，不支持重放',
    };
  }
  if (run.kind === 'intent' || run.kind === 'chat' || run.kind === 'refine') {
    return { replay: null, blockedReason: '意图判断 / 问答 / 诉求提炼为内部预处理步骤，不支持重放' };
  }
  const agent = run.agent;
  if (!isDebugAgentKey(agent)) {
    return { replay: null, blockedReason: '未知角色，无法重建上下文' };
  }

  const input: DebugContextInput = { agent };
  const needsPrompt = agent === 'mike' || agent === 'emma' || agent === 'bob' || agent === 'alex';
  if (needsPrompt) input.prompt = project?.initialPrompt ?? '';

  if (agent === 'bob' || agent === 'alex') {
    const planAtTime = latestBefore(plans, run.createdAt);
    const latestPlan = [...plans].sort((a, b) => a.version - b.version).pop() ?? null;
    const plan = planAtTime ?? latestPlan;
    if (plan) input.plan = plan.plan;
  }

  if (agent === 'editor' || agent === 'healer') {
    const baseVersion = latestBefore(versions, run.createdAt);
    const html = baseVersion ? versionHtml[baseVersion.id] : undefined;
    if (!html) {
      return { replay: null, blockedReason: '缺少该时间点的版本 HTML，无法重建上下文' };
    }
    input.currentHtml = html;
  }

  if (agent === 'editor') {
    const instruction = latestBefore(messages, run.createdAt, (m) => m.role === 'user' && m.kind === 'edit');
    if (!instruction) return { replay: null, blockedReason: '缺少对应的修改指令消息，无法重建上下文' };
    input.instruction = instruction.content;
  }

  if (agent === 'healer') {
    const healMessage = latestBefore(messages, run.createdAt, (m) => m.kind === 'heal');
    input.errorMessage = (healMessage?.content ?? '').replace(/^运行时错误：/, '').trim() || '未知运行时错误';
  }

  const recorded = run.promptVersion;
  return {
    replay: {
      input,
      reconstructed: true,
      promptVersionMismatch: Boolean(recorded && recorded !== currentPromptVersion),
    },
    blockedReason: null,
  };
}

function actionLabel(spans: readonly TraceSpan[]): string {
  const kinds = new Set(spans.map((span) => span.kind));
  if (kinds.has('triage')) return '创建 · 规划';
  if (kinds.has('plan') && !kinds.has('build') && !kinds.has('edit')) return '重新规划';
  if (kinds.has('edit')) return '迭代修改';
  if (kinds.has('chat')) return '项目问答';
  if (kinds.has('build')) return '批准 · 构建';
  if (kinds.has('heal')) return '手动修复';
  if (kinds.has('probe')) return '运行时探测';
  if (kinds.has('validate')) return '契约校验';
  return '运行';
}

export function buildDebugTrace(input: BuildDebugTraceInput): DebugTraceResponse {
  const currentPromptVersion = input.currentPromptVersion ?? PROMPT_VERSION;
  const versionHtml = input.versionHtml ?? {};
  const ordered = [...input.runs].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

  const spans: TraceSpan[] = ordered.map((run) => {
    const { meta, parseError } = parseMeta(run.metaJson);
    const { replay, blockedReason } = buildReplay(
      run,
      input.project,
      input.versions,
      input.messages,
      input.plans,
      versionHtml,
      currentPromptVersion,
    );
    return {
      id: run.id,
      runId: run.runId,
      kind: run.kind,
      agent: run.agent,
      tool: run.tool,
      status: run.status,
      model: run.model,
      promptVersion: run.promptVersion,
      promptTokens: run.promptTokens,
      completionTokens: run.completionTokens,
      costEst: run.costEst,
      durationMs: run.durationMs,
      ttftMs: run.ttftMs,
      errorCode: run.errorCode,
      createdAt: run.createdAt,
      meta,
      metaParseError: parseError,
      replay,
      replayBlockedReason: blockedReason,
      artifact: findArtifact(run, input.versions, input.plans),
    };
  });

  const found = spans.length > 0;
  let summary: DebugTraceSummary | null = null;
  if (found) {
    const startedAt = Math.min(...spans.map((s) => s.createdAt));
    const endedAt = Math.max(...spans.map((s) => s.createdAt + s.durationMs));
    let promptTokens = 0;
    let completionTokens = 0;
    let costEst = 0;
    for (const span of spans) {
      promptTokens += span.promptTokens;
      completionTokens += span.completionTokens;
      costEst += span.costEst;
    }
    // 以最后一步的状态为准：中间步骤失败后被后续步骤（如 Healer 自愈）恢复 → 链路仍算成功
    const lastSpan = spans[spans.length - 1]!;
    const status: DebugTraceSummary['status'] =
      lastSpan.status === 'failed' ? 'failed' : lastSpan.status === 'cancelled' ? 'cancelled' : 'succeeded';
    const promptVersions = [...new Set(spans.map((s) => s.promptVersion).filter(Boolean))];
    const models = [...new Set(spans.map((s) => s.model).filter((m): m is string => Boolean(m)))];
    const errorCodes = [...new Set(spans.map((s) => s.errorCode).filter((c): c is string => Boolean(c)))];
    summary = {
      action: actionLabel(spans),
      status,
      startedAt,
      endedAt,
      durationMs: Math.max(0, endedAt - startedAt),
      promptTokens,
      completionTokens,
      costEst: Math.round(costEst * 1_000_000) / 1_000_000,
      promptVersions,
      models,
      errorCodes,
      spanCount: spans.length,
      retryCount: spans.filter((s) => s.kind === 'retry' || s.meta?.step === 'retry').length,
      healCount: spans.filter((s) => s.kind === 'heal').length,
    };
  }

  return {
    runId: input.runId,
    found,
    project: input.project
      ? {
          id: input.project.id,
          slug: input.project.slug,
          title: input.project.title,
          status: input.project.status,
          initialPrompt: input.project.initialPrompt,
        }
      : null,
    summary,
    spans,
    versions: [...input.versions].sort((a, b) => a.number - b.number),
    currentPromptVersion,
    promptVersionMismatch: promptVersionsIncludeMismatch(spans, currentPromptVersion),
  };
}

function promptVersionsIncludeMismatch(spans: readonly TraceSpan[], current: string): boolean {
  return spans.some((s) => Boolean(s.promptVersion) && s.promptVersion !== current);
}
