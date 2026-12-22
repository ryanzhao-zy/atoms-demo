import type { ChatMessage, ChatPurpose } from '../llm/types.ts';
import type {
  AgentId,
  Blueprint,
  ModelRole,
  Plan,
  ProjectStatus,
  RunKind,
  RunStatus,
  ToolName,
  TriageResult,
  VerifyIssue,
  VersionMetaDTO,
} from '../types.ts';

// ─── 调试工具台的共享类型（服务端与客户端只用类型，不打包运行时）──────────────────

export type DebugAgentKey = 'mike' | 'emma' | 'bob' | 'alex' | 'editor' | 'healer';
export type DebugNeed = 'plan' | 'html' | 'instruction' | 'error';

export interface DebugAgentMeta {
  key: DebugAgentKey;
  name: string;
  label: string;
  role: string;
  purpose: ChatPurpose;
  modelRole: ModelRole;
  maxOutputTokens: number;
  description: string;
  needs: DebugNeed[];
}

export interface DebugContextInput {
  agent: DebugAgentKey;
  prompt?: string | null;
  plan?: Plan | null;
  currentHtml?: string | null;
  instruction?: string | null;
  errorMessage?: string | null;
  errorStack?: string | null;
}

export interface DebugContext {
  agent: DebugAgentKey;
  name: string;
  label: string;
  role: string;
  purpose: ChatPurpose;
  modelRole: ModelRole;
  maxOutputTokens: number;
  promptVersion: string;
  system: string;
  user: string;
  messages: ChatMessage[];
  contextParts: string[];
  stats: { systemChars: number; userChars: number; totalChars: number; estPromptTokens: number };
}

export type DebugAnalysis =
  | { kind: 'triage'; parsed: TriageResult }
  | { kind: 'plan'; parsed: Plan }
  | { kind: 'blueprint'; parsed: Blueprint | null }
  | { kind: 'html'; extracted: boolean; ok: boolean; issues: VerifyIssue[]; htmlChars: number; bytes: number };

export interface DebugUsage {
  promptTokens: number;
  completionTokens: number;
  costEst: number;
}

export interface DebugRunResponse {
  ok: boolean;
  error: { code: string; message: string } | null;
  agent: DebugAgentKey;
  purpose: ChatPurpose;
  model: string;
  modelRole: ModelRole;
  promptVersion: string;
  overridden: { system: boolean; user: boolean };
  maxOutputTokens: number;
  text: string;
  usage: DebugUsage;
  durationMs: number;
  ttftMs: number;
  result: DebugAnalysis | null;
}

export interface DebugMetaResponse {
  promptVersion: string;
  llm: { mode: 'mock' | 'live'; model: string };
  agents: (DebugAgentMeta & { model: string })[];
  evalPrompts: { id: string; prompt: string }[];
  samples: { prompt: string; plan: string; html: string; instruction: string; error: string };
}

// ─── Trace 调试（traceId = runId）─────────────────────────────────────────────

export interface TraceReplay {
  /** 按记录引用重建的输入（带入调试台试跑时使用） */
  input: DebugContextInput;
  /** 恒为 true：上下文按当前产物 + 当前 prompt 重建，不是当时快照 */
  reconstructed: boolean;
  /**  记录时的 prompt_version 与当前不一致（重建仅供参考） */
  promptVersionMismatch: boolean;
}

export interface TraceSpanArtifact {
  label: string;
  versionId?: string;
}

export interface TraceSpan {
  /** runs 行 id（步骤 id） */
  id: string;
  runId: string;
  kind: RunKind;
  agent: AgentId | null;
  tool: ToolName | null;
  status: RunStatus;
  model: string | null;
  promptVersion: string;
  promptTokens: number;
  completionTokens: number;
  costEst: number;
  durationMs: number;
  ttftMs: number;
  errorCode: string | null;
  createdAt: number;
  meta: Record<string, unknown> | null;
  metaParseError: boolean;
  replay: TraceReplay | null;
  replayBlockedReason: string | null;
  artifact: TraceSpanArtifact | null;
}

export interface DebugTraceSummary {
  action: string;
  status: 'succeeded' | 'failed' | 'cancelled';
  startedAt: number;
  endedAt: number;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  costEst: number;
  promptVersions: string[];
  models: string[];
  errorCodes: string[];
  spanCount: number;
  retryCount: number;
  healCount: number;
}

export interface DebugTraceResponse {
  runId: string;
  found: boolean;
  project: {
    id: string;
    slug: string;
    title: string;
    status: ProjectStatus;
    initialPrompt: string;
  } | null;
  summary: DebugTraceSummary | null;
  spans: TraceSpan[];
  versions: VersionMetaDTO[];
  currentPromptVersion: string;
  promptVersionMismatch: boolean;
}
