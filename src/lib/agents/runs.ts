import type { ChatMessage, ChatPurpose, LLMProvider } from '../llm/types.ts';
import type { Store } from '../store/types.ts';
import type { AgentId, ModelRole, RunKind, ToolName } from '../types.ts';
import { PROMPT_VERSION } from '../contracts/policy.ts';
import { estimateCost, resolveModel } from '../llm/models.ts';
import { toErrorCode } from '../errors.ts';
import { exportSpan, startSpan } from '../apm.ts';
import { canUseTool } from './registry.ts';

export interface Deps {
  store: Store;
  provider: LLMProvider;
}

export interface LLMResult {
  text: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costEst: number;
  durationMs: number;
  ttftMs: number;
}

function kindForPurpose(purpose: ChatPurpose): RunKind {
  switch (purpose) {
    case 'triage':
      return 'triage';
    case 'build':
      return 'build';
    case 'edit':
      return 'edit';
    case 'heal':
      return 'heal';
    case 'intent':
      return 'intent';
    case 'chat':
      return 'chat';
    case 'refine':
      return 'refine';
    default:
      return 'plan';
  }
}

export interface CallLLMOpts {
  deps: Deps;
  projectId: string;
  runId: string;
  agent: AgentId;
  modelRole: ModelRole;
  purpose: ChatPurpose;
  messages: ChatMessage[];
  signal: AbortSignal;
  maxOutputTokens?: number;
  onDelta?: (text: string) => void;
  meta?: Record<string, unknown>;
}

/** 单次模型调用：resolveModel(role) → 流式 → 写 runs（成功 / 失败 / 取消） */
export async function callLLM(opts: CallLLMOpts): Promise<LLMResult> {
  const spec = resolveModel(opts.modelRole);
  const startedAt = Date.now();
  const span = startSpan(
    'llm.chat',
    {
      project_id: opts.projectId,
      run_id: opts.runId,
      agent: opts.agent,
      purpose: opts.purpose,
      model_role: opts.modelRole,
      model: spec.model,
    },
    { traceId: opts.runId },
  );
  let ttftMs = 0;
  let text = '';
  let promptTokens = 0;
  let completionTokens = 0;
  try {
    for await (const chunk of opts.deps.provider.streamChat({
      purpose: opts.purpose,
      model: spec.model,
      messages: opts.messages,
      maxOutputTokens: opts.maxOutputTokens ?? spec.maxOutputTokens,
      signal: opts.signal,
    })) {
      if (chunk.type === 'text') {
        if (!ttftMs) ttftMs = Date.now() - startedAt;
        text += chunk.text;
        opts.onDelta?.(chunk.text);
      } else {
        promptTokens = chunk.promptTokens;
        completionTokens = chunk.completionTokens;
      }
    }
    if (completionTokens === 0) completionTokens = Math.ceil(text.length / 2.5);
    if (promptTokens === 0) promptTokens = Math.ceil(opts.messages.reduce((n, m) => n + m.content.length, 0) / 3);
    const durationMs = Date.now() - startedAt;
    const costEst = estimateCost(promptTokens, completionTokens, spec);
    await opts.deps.store
      .addRun({
        projectId: opts.projectId,
        runId: opts.runId,
        kind: kindForPurpose(opts.purpose),
        agent: opts.agent,
        status: 'succeeded',
        model: spec.model,
        promptVersion: PROMPT_VERSION,
        promptTokens,
        completionTokens,
        costEst,
        durationMs,
        ttftMs,
        metaJson: opts.meta
          ? JSON.stringify({ ...opts.meta, purpose: opts.purpose, role: opts.modelRole })
          : JSON.stringify({ purpose: opts.purpose, role: opts.modelRole }),
      })
      .catch(() => {});
    span.end({
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      duration_ms: durationMs,
      ttft_ms: ttftMs,
      cost_est: costEst,
    });
    return { text, model: spec.model, promptTokens, completionTokens, costEst, durationMs, ttftMs };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const code = toErrorCode(err);
    const aborted = err instanceof Error && err.name === 'AbortError';
    span.fail(err, { duration_ms: durationMs, error_code: code, aborted });
    await opts.deps.store
      .addRun({
        projectId: opts.projectId,
        runId: opts.runId,
        kind: kindForPurpose(opts.purpose),
        agent: opts.agent,
        status: aborted ? 'cancelled' : 'failed',
        model: spec.model,
        promptVersion: PROMPT_VERSION,
        promptTokens,
        completionTokens,
        costEst: 0,
        durationMs,
        ttftMs,
        errorCode: code,
        metaJson: JSON.stringify({ purpose: opts.purpose, role: opts.modelRole }),
      })
      .catch(() => {});
    throw err;
  }
}

export interface ToolRunInput {
  deps: Deps;
  projectId: string;
  runId: string;
  kind: RunKind;
  tool: ToolName;
  ok: boolean;
  durationMs: number;
  agent?: AgentId | null;
  errorCode?: string | null;
  meta?: Record<string, unknown>;
}

/** 确定性工具 / 校验 / 探测的 trace 行（best-effort，不阻塞主流程） */
export async function recordToolRun(input: ToolRunInput): Promise<void> {
  // 工具白名单（ADR-002）：带 agent 的工具调用必须在该角色的允许列表内
  if (input.agent && !canUseTool(input.agent, input.tool)) return;
  const finishedAt = Date.now();
  exportSpan({
    name: `tool.${input.tool}`,
    traceId: input.runId,
    startTimeMs: finishedAt - Math.max(0, input.durationMs),
    endTimeMs: finishedAt,
    attributes: {
      project_id: input.projectId,
      run_id: input.runId,
      agent: input.agent ?? undefined,
      tool: input.tool,
      kind: input.kind,
      ok: input.ok,
      error_code: input.errorCode ?? undefined,
    },
    status: input.ok ? 'ok' : 'error',
    errorMessage: input.ok ? undefined : (input.errorCode ?? 'tool failed'),
  });
  await input.deps.store
    .addRun({
      projectId: input.projectId,
      runId: input.runId,
      kind: input.kind,
      agent: input.agent ?? null,
      tool: input.tool,
      status: input.ok ? 'succeeded' : 'failed',
      promptVersion: PROMPT_VERSION,
      durationMs: input.durationMs,
      errorCode: input.errorCode ?? null,
      metaJson: input.meta ? JSON.stringify(input.meta) : null,
    })
    .catch(() => {});
}
