// ─── v1.0 契约类型（ADR-002）──────────────────────────────────────────────────

export type AgentId =
  | 'mike'
  | 'emma'
  | 'bob'
  | 'alex'
  | 'editor'
  | 'healer' // v1.0 启用
  | 'judge'
  | 'iris'
  | 'sarah'
  | 'adrian'
  | 'david'; // 预留

export type ModelRole = 'fast' | 'coder' | 'judge' | 'research';

export type ProjectStatus =
  'planning' | 'awaiting_approval' | 'building' | 'verifying' | 'healing' | 'ready' | 'error' | 'racing'; // 预留 v1.1

export type VersionKind = 'initial' | 'edit' | 'heal';
export type PublishMode = 'latest' | 'pinned';
export type PlanStatus = 'draft' | 'approved' | 'edited' | 'superseded' | 'expired';
export type RunKind =
  | 'triage'
  | 'plan'
  | 'build'
  | 'edit'
  | 'heal'
  | 'validate'
  | 'probe'
  | 'verify'
  | 'retry'
  | 'intent'
  | 'chat'
  | 'refine';
export type RunStatus = 'succeeded' | 'failed' | 'cancelled';

export type ErrorCode =
  | 'INVALID_ARGUMENT'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'IDEMPOTENCY_CONFLICT'
  | 'STATE_CONFLICT'
  | 'CONFIRM_EXPIRED'
  | 'QUOTA_EXCEEDED'
  | 'INSUFFICIENT_CREDITS'
  | 'RATE_LIMITED'
  | 'LLM_AUTH'
  | 'LLM_RATE_LIMIT'
  | 'LLM_TIMEOUT'
  | 'LLM_TRUNCATED'
  | 'LLM_BAD_OUTPUT'
  | 'VALIDATION_FAILED'
  | 'RETRY_EXHAUSTED'
  | 'PROBE_TIMEOUT'
  | 'PROBE_RUNTIME_ERROR'
  | 'HEAL_BUDGET_EXHAUSTED'
  | 'VERIFY_REQUIRED'
  | 'INTERRUPTED'
  | 'CANCELLED'
  | 'INTERNAL'
  | 'CLOUD_UNAVAILABLE'
  | 'DEPLOY_FAILED'
  | 'RACE_FAILED';

export type ArtifactType =
  'TriageResult' | 'Brief' | 'Plan' | 'Blueprint' | 'AppArtifact' | 'VerifyReport' | 'HumanDecision' | 'Instruction';

export type ToolName =
  | 'project.read'
  | 'app.write'
  | 'html.validate'
  | 'runtime.probe'
  | 'version.snapshot'
  | 'element.edit'
  | 'race.score'
  | 'version.diff'
  | 'cloud.data.list'
  | 'cloud.data.read'
  | 'cloud.data.write'
  | 'cloud.deploy.preview'
  | 'cloud.deploy.prod'
  | 'project.export_github'
  | 'research.search'
  | 'analytics.query'
  | 'workspace.fs'
  | 'workspace.terminal'
  | 'workspace.build';

// ─── 产物 ─────────────────────────────────────────────────────────────────────

export type TriageComplexity = 'simple' | 'standard' | 'complex';

export interface TriageRole {
  id: AgentId;
  reason: string;
}

export interface TriageResult {
  complexity: TriageComplexity;
  roles: TriageRole[];
  skipped: TriageRole[];
  summary: string;
}

export interface Brief {
  goal: string;
  audience?: string;
  constraints: string[];
  deliverables: string[];
  successCriteria: string[];
}

export interface Blueprint {
  pages: { name: string; purpose: string }[];
  dataModel: { name: string; fields: string[] }[];
  interactions: { name: string; behavior: string }[];
  techNotes: string[];
}

export interface Plan {
  title: string;
  summary: string;
  features: string[];
  interactions?: string[];
  blueprint?: Blueprint;
}

export interface VerifyIssue {
  code: string;
  severity: 'blocker' | 'warning';
  message: string;
  detail?: string;
}

export interface VerifyReport {
  stage: 'static' | 'probe' | 'server';
  ok: boolean;
  issues: VerifyIssue[];
}

export interface HumanDecision {
  action: 'approve' | 'edit' | 'replan';
  edited: boolean;
  auto: boolean;
  plan?: Plan;
}

// ─── DTO ──────────────────────────────────────────────────────────────────────

export interface ProjectDTO {
  id: string;
  slug: string;
  owner: string;
  title: string;
  initialPrompt: string;
  status: ProjectStatus;
  currentVersionId: string | null;
  activeRunId: string | null;
  publishMode: PublishMode;
  publishedVersionId: string | null;
  isSeed: boolean;
  createdAt: number;
  updatedAt: number;
  versionCount: number;
}

export type MessageRole = 'user' | 'assistant';
export type MessageKind = 'prompt' | 'edit' | 'heal' | 'plan' | 'result' | 'chat';

export interface MessageDTO {
  id: string;
  projectId: string;
  role: MessageRole;
  kind: MessageKind;
  content: string;
  versionId: string | null;
  createdAt: number;
}

export interface VersionMetaDTO {
  id: string;
  projectId: string;
  number: number;
  kind: VersionKind;
  summary: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  durationMs: number;
  parentId: string | null;
  createdAt: number;
  /** 服务端沙箱验收结论（列表 / 详情轻量返回） */
  verification?: VersionVerification | null;
}

/** 服务端沙箱验收记录（写入 versions.verify_json；历史明细在 runs kind='verify'） */
export interface VersionVerification {
  /** 结论来源：server=服务端真执行，mock=服务端静态推断（不权威），client=仅浏览器自检，none=未验收 */
  verifiedBy: 'server' | 'mock' | 'client' | 'none';
  engine: string;
  ok: boolean;
  /** 是否可作为交付验收依据（mock / off 恒为 false） */
  authoritative: boolean;
  issues: VerifyIssue[];
  durationMs: number;
  degraded?: string;
  evidence: Record<string, unknown>;
  ranAt: number;
}

export interface VersionDTO extends VersionMetaDTO {
  html: string;
  /** 多文件产物（可选）：文件路径 → 原文。无 files 时为单文件 HTML 版本 */
  files?: Record<string, string> | null;
  /** 服务端沙箱验收结论（可选，未验收为 null） */
  verification?: VersionVerification | null;
}

export interface PlanDTO {
  id: string;
  projectId: string;
  version: number;
  status: PlanStatus;
  plan: Plan;
  editedByUser: boolean;
  createdAt: number;
  approvedAt: number | null;
  expiresAt: number;
}

export interface RunDTO {
  id: string;
  projectId: string;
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
  metaJson: string | null;
  createdAt: number;
}

/** 一次用户动作的运行链路摘要（traceId = runId） */
export interface ProjectTraceSummary {
  runId: string;
  startedAt: number;
  endedAt: number;
  calls: number;
  kinds: RunKind[];
}

export interface ProjectDetailDTO {
  project: ProjectDTO;
  messages: MessageDTO[];
  versions: VersionMetaDTO[];
  plans: PlanDTO[];
  /** 最近运行链路（traceId = runId），新 → 旧；旧数据 / 无运行时省略或为空 */
  traces?: ProjectTraceSummary[];
}

// ─── 基础设施：持久化任务队列 / 事件日志 ──────────────────────────────────────────

export type JobKind = 'planning' | 'build' | 'replan' | 'edit' | 'probe' | 'heal';
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface JobDTO {
  id: string;
  projectId: string;
  runId: string;
  kind: JobKind;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  availableAt: number;
  leaseExpiresAt: number | null;
  workerId: string | null;
  cancelRequested: boolean;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface RunEventDTO {
  /** 全局单调递增事件 id，用作 SSE `id:` 与 `Last-Event-ID` 游标 */
  id: number;
  projectId: string;
  runId: string | null;
  type: string;
  /** 完整 SSE 事件 JSON（封套 v/ts/type/…） */
  payload: string;
  createdAt: number;
}

// ─── 商业化：积分账本（Phase 1）──────────────────────────────────────────────────

export type CreditLedgerType = 'recharge' | 'hold' | 'settle' | 'refund';

export interface CreditLedgerDTO {
  id: string;
  owner: string;
  type: CreditLedgerType;
  /** 带符号的余额变动：充值 +、冻结 -、结算退回差额 +、失败/取消退回 + */
  amount: number;
  balanceAfter: number;
  refId: string;
  metaJson: string | null;
  createdAt: number;
}

// ─── 产品埋点（ADR-005 · 精简版）：只统计消费 token 的动作 PV / UV ──────────────

export interface AnalyticsEventDTO {
  id: string;
  /** 消费 token 的动作：planning | build | replan | edit | heal */
  name: string;
  /** 动作发起者（匿名 owner cookie；UV 去重口径） */
  owner: string;
  /** 分析时区自然日 YYYY-MM-DD */
  day: string;
  createdAt: number;
}

// ─── 标签 ─────────────────────────────────────────────────────────────────────

export const AGENT_LABELS: Record<AgentId, string> = {
  mike: '分诊 · 组队',
  emma: '产品规划',
  bob: '架构蓝图',
  alex: '全栈构建',
  editor: '迭代修改',
  healer: '自动修复',
  judge: '评审',
  iris: '深度调研',
  sarah: 'SEO',
  adrian: '投放',
  david: '数据分析',
};

export const AGENT_NAMES: Record<AgentId, string> = {
  mike: 'Mike',
  emma: 'Emma',
  bob: 'Bob',
  alex: 'Alex',
  editor: 'Alex',
  healer: 'Healer',
  judge: 'Judge',
  iris: 'Iris',
  sarah: 'Sarah',
  adrian: 'Adrian',
  david: 'David',
};

// ─── SSE 事件（封套 v:1）──────────────────────────────────────────────────────

interface SSEBase {
  v: 1;
  ts: number;
}

export type SSEEvent =
  | (SSEBase & { type: 'project'; project: { id: string; slug: string; title: string } })
  | (SSEBase & { type: 'stage'; agent: AgentId; status: 'start' | 'done'; label: string })
  | (SSEBase & { type: 'intent'; intent: 'chat' | 'edit' })
  | (SSEBase & { type: 'chat_done' })
  | (SSEBase & {
      type: 'triage';
      complexity: TriageComplexity;
      roles: TriageRole[];
      skipped: TriageRole[];
      summary: string;
    })
  | (SSEBase & { type: 'plan_draft'; planId: string; plan: Plan; status: 'draft' })
  | (SSEBase & { type: 'plan_approved'; planId: string; edited: boolean; auto: boolean })
  | (SSEBase & { type: 'delta'; agent: AgentId; text: string })
  | (SSEBase & { type: 'verify'; stage: 'static' | 'probe' | 'server'; ok: boolean; issues: VerifyIssue[] })
  | (SSEBase & { type: 'probe_request'; versionId: string; windowMs: number })
  | (SSEBase & { type: 'heal'; trigger: 'static' | 'probe' | 'server'; attempt: number; ok: boolean })
  | (SSEBase & { type: 'version'; version: VersionDTO })
  | (SSEBase & { type: 'error'; code: ErrorCode; message: string; retryable?: boolean; traceId?: string })
  | (SSEBase & { type: 'done'; projectId: string; status: ProjectStatus; versionId?: string });

// 事件构造函数：统一补齐 v / ts
export function sseEvent<T extends SSEEvent>(event: Omit<T, 'v' | 'ts'>): T {
  return { ...(event as object), v: 1, ts: Date.now() } as T;
}
