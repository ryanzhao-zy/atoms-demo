import type {
  AgentId,
  AnalyticsEventDTO,
  CreditLedgerDTO,
  CreditLedgerType,
  JobDTO,
  JobKind,
  JobStatus,
  MessageDTO,
  MessageKind,
  MessageRole,
  Plan,
  PlanDTO,
  PlanStatus,
  ProjectDTO,
  ProjectStatus,
  PublishMode,
  RunDTO,
  RunEventDTO,
  RunKind,
  RunStatus,
  ToolName,
  VersionDTO,
  VersionKind,
  VersionMetaDTO,
  VersionVerification,
} from '../types.ts';

export interface CreateProjectInput {
  id: string;
  slug: string;
  owner: string;
  title: string;
  initialPrompt: string;
  status?: ProjectStatus;
  isSeed?: boolean;
  activeRunId?: string | null;
  now?: number;
}

export interface UpdateProjectPatch {
  title?: string;
  status?: ProjectStatus;
  currentVersionId?: string | null;
  activeRunId?: string | null;
  publishMode?: PublishMode;
  publishedVersionId?: string | null;
}

export interface CasExpectation {
  status?: ProjectStatus;
  activeRunId?: string | null;
}

export interface AddMessageInput {
  id?: string;
  projectId: string;
  role: MessageRole;
  kind: MessageKind;
  content: string;
  versionId?: string | null;
  now?: number;
}

export interface AddVersionInput {
  id?: string;
  projectId: string;
  kind: VersionKind;
  html: string;
  summary: string;
  /** 多文件产物（可选）：文件路径 → 原文。存在时优先于 html 作为工程源码展示 */
  files?: Record<string, string> | null;
  plan?: Plan | null;
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
  durationMs?: number;
  parentId?: string | null;
  now?: number;
}

export interface CreatePlanInput {
  id?: string;
  projectId: string;
  plan: Plan;
  expiresAt: number;
  now?: number;
}

export interface UpdatePlanPatch {
  status?: PlanStatus;
  plan?: Plan;
  editedByUser?: boolean;
  approvedAt?: number | null;
}

export interface AddRunInput {
  id?: string;
  projectId: string;
  runId: string;
  kind: RunKind;
  agent?: AgentId | null;
  tool?: ToolName | null;
  status?: RunStatus;
  model?: string | null;
  promptVersion?: string;
  promptTokens?: number;
  completionTokens?: number;
  costEst?: number;
  durationMs?: number;
  ttftMs?: number;
  errorCode?: string | null;
  metaJson?: string | null;
  now?: number;
}

export interface IdempotencyRecord {
  owner: string;
  key: string;
  endpoint: string;
  requestHash: string;
  resourceId: string | null;
  responseStatus: number;
  responseBody: string;
  createdAt: number;
}

export interface QuotaResult {
  ok: boolean;
  used: number;
  limit: number;
}

export interface EnqueueJobInput {
  id?: string;
  projectId: string;
  runId: string;
  kind: JobKind;
  payload?: Record<string, unknown>;
  maxAttempts?: number;
  availableAt?: number;
  now?: number;
}

export interface ClaimJobInput {
  workerId: string;
  leaseMs: number;
  now?: number;
}

export interface AppendRunEventInput {
  projectId: string;
  runId?: string | null;
  type: string;
  payload: string;
  now?: number;
}

export interface ApplyCreditEntryInput {
  id?: string;
  owner: string;
  type: CreditLedgerType;
  /** 带符号的余额变动；负数（hold）要求余额充足，否则不生效 */
  amount: number;
  refId: string;
  metaJson?: string | null;
  now?: number;
}

export interface ApplyCreditEntryResult {
  /** 余额变动是否成功（或幂等命中已有记录） */
  ok: boolean;
  /** 本次是否实际写入（false = 幂等重复或余额不足） */
  applied: boolean;
  /** 是否命中同一 (owner, type, refId) 的幂等记录 */
  duplicate: boolean;
  entry: CreditLedgerDTO | null;
  balance: number;
}

export interface AnalyticsEventInput {
  id?: string;
  name: string;
  owner: string;
  /** 分析时区自然日（缺省按 UTC dayKey(now)） */
  day?: string;
  now?: number;
}

/** 单个消费 token 动作的 PV / UV（按 今日 / 区间 / 累计 三个时间窗） */
export interface ActionAnalyticsRow {
  action: string;
  todayPv: number;
  todayUv: number;
  rangePv: number;
  rangeUv: number;
  totalPv: number;
  totalUv: number;
}

export interface ActionAnalyticsResult {
  rows: ActionAnalyticsRow[];
  /** 跨动作去重后的合计（UV 是去重 owner 数，不是各行 UV 相加） */
  overall: Omit<ActionAnalyticsRow, 'action'>;
}

/**
 * 持久化仓储的统一接口（全部异步）。
 * SQLite（本地/单机）与 PostgreSQL（云端/容器）两套实现，同一份契约测试。
 * 单一事实源：projects / plans / messages / versions / runs / quotas / idempotency_keys。
 */
export interface Store {
  createProject(input: CreateProjectInput): Promise<ProjectDTO>;
  getProject(id: string): Promise<ProjectDTO | null>;
  getProjectBySlug(slug: string): Promise<ProjectDTO | null>;
  updateProject(id: string, patch: UpdateProjectPatch, now?: number): Promise<void>;
  /** 条件更新（CAS）：只有 status + active_run_id 匹配时才生效；返回是否成为唯一写者 */
  casUpdateProject(id: string, expect: CasExpectation, patch: UpdateProjectPatch, now?: number): Promise<boolean>;
  deleteProject(id: string): Promise<void>;
  listProjectsByOwner(owner: string, limit?: number): Promise<ProjectDTO[]>;
  listSeedProjects(limit?: number): Promise<ProjectDTO[]>;
  /** 回收非终态超时项目：CAS → error(INTERRUPTED)。返回被回收的 (id, owner, runId) 列表 */
  reapStaleProjects(staleBefore: number, now?: number): Promise<{ id: string; owner: string; runId: string | null }[]>;
  /** 回收过期的待审批项目：plans.expires_at < now → 计划 expired，项目 CAS → error。返回被回收的 (id, owner) 列表 */
  expirePendingPlans(now?: number): Promise<{ id: string; owner: string }[]>;

  addMessage(input: AddMessageInput): Promise<MessageDTO>;
  listMessages(projectId: string): Promise<MessageDTO[]>;

  addVersion(input: AddVersionInput): Promise<VersionMetaDTO>;
  getVersion(id: string): Promise<VersionDTO | null>;
  getVersionMeta(id: string): Promise<VersionMetaDTO | null>;
  listVersions(projectId: string): Promise<VersionMetaDTO[]>;
  /** 写入 / 清空服务端沙箱验收结论（versions.verify_json） */
  setVersionVerification(versionId: string, verification: VersionVerification | null): Promise<boolean>;
  hasHealChild(versionId: string): Promise<boolean>;

  createPlan(input: CreatePlanInput): Promise<PlanDTO>;
  getPlan(id: string): Promise<PlanDTO | null>;
  getLatestPlan(projectId: string): Promise<PlanDTO | null>;
  listPlans(projectId: string): Promise<PlanDTO[]>;
  updatePlan(id: string, patch: UpdatePlanPatch): Promise<void>;
  supersedePlans(projectId: string): Promise<void>;

  addRun(input: AddRunInput): Promise<RunDTO>;
  listRuns(opts?: { limit?: number; projectId?: string; runId?: string }): Promise<RunDTO[]>;
  /** 项目最近一次运行的 runId（= traceId）；无 runs 返回 null */
  getLatestRunId(projectId: string): Promise<string | null>;

  /** 准入 hold：day 计数 +1（不超过 limit）；返回是否成功与当前用量 */
  consumeQuota(owner: string, limitPerDay: number, now?: number): Promise<QuotaResult>;
  /** 返还一次配额（失败 / 取消 / 中断）；按 day 计数减 1（不低于 0） */
  refundQuota(owner: string, now?: number): Promise<void>;

  getIdempotency(owner: string, key: string): Promise<IdempotencyRecord | null>;
  /** 原子插入（唯一约束 owner+key）：插入成功返回 true；已存在返回 false */
  insertIdempotency(record: IdempotencyRecord): Promise<boolean>;
  /** 删除幂等记录（占位后请求失败时回滚，避免失败请求留下可重放的 200 响应） */
  deleteIdempotency(owner: string, key: string): Promise<void>;

  // ─── 基础设施：持久化任务队列 / 事件日志 / 限流计数 ──────────────────────────────
  /** 入队一个可持久化的运行任务（默认 status=queued、maxAttempts=2） */
  enqueueJob(input: EnqueueJobInput): Promise<JobDTO>;
  /** 原子领取下一个可执行任务（queued 到期 或 running 租约过期的可重试任务）；无任务返回 null */
  claimJob(input: ClaimJobInput): Promise<JobDTO | null>;
  /** 续租；返回 ok=false 表示租约已被接管/任务已终止，cancelRequested 通知 worker 主动中止 */
  heartbeatJob(
    id: string,
    workerId: string,
    leaseMs: number,
    now?: number,
  ): Promise<{ ok: boolean; cancelRequested: boolean }>;
  /** 完成任务（仅当仍由该 worker 持有时生效），释放租约 */
  completeJob(
    id: string,
    workerId: string,
    status: 'succeeded' | 'failed' | 'cancelled',
    lastError?: string | null,
    now?: number,
  ): Promise<boolean>;
  getJob(id: string): Promise<JobDTO | null>;
  listJobs(opts?: { projectId?: string; runId?: string; status?: JobStatus; limit?: number }): Promise<JobDTO[]>;
  /** 请求取消某 project+run 下的 queued/running 任务（置 cancel_requested=1，由 worker 中止并收口）；返回命中数 */
  requestCancelJob(projectId: string, runId: string, now?: number): Promise<number>;

  /** 追加一条可回放的 SSE 事件（payload 为完整事件 JSON），返回带全局递增 id 的事件 */
  appendRunEvent(input: AppendRunEventInput): Promise<RunEventDTO>;
  /** 按项目（可选 runId）与游标 id 读取事件（升序），用于 SSE 首播 / Last-Event-ID 续传 */
  listRunEvents(opts: { projectId: string; runId?: string; afterId?: number; limit?: number }): Promise<RunEventDTO[]>;
  getLatestRunEventId(projectId: string): Promise<number>;
  getFirstRunEventId(projectId: string, runId: string): Promise<number | null>;
  pruneRunEvents(before: number): Promise<number>;

  /** 原子累加一个固定窗口限流桶（首次写入 count=1，之后 count+1）；返回最新计数与窗口重置时间 */
  hitRateLimit(bucket: string, resetAt: number, now?: number): Promise<{ count: number; resetAt: number }>;
  pruneRateLimits(before: number): Promise<number>;

  // ─── 商业化：积分钱包 / 账本（Phase 1）──────────────────────────────────────────
  /** 当前积分余额（无钱包记录时为 0） */
  getCreditBalance(owner: string): Promise<number>;
  /** 按 (owner, type, refId) 查账本记录（幂等键） */
  getCreditEntry(owner: string, type: CreditLedgerType, refId: string): Promise<CreditLedgerDTO | null>;
  /**
   * 原子记账：wallets.balance += amount（负数要求余额充足）+ 写 credit_ledger。
   * 同一 (owner, type, refId) 唯一：重复调用幂等返回已有记录（applied=false, duplicate=true），不会重复扣/加。
   */
  applyCreditEntry(input: ApplyCreditEntryInput): Promise<ApplyCreditEntryResult>;
  /** 积分流水（按时间倒序，默认最近 50 条） */
  listCreditLedger(owner: string, limit?: number): Promise<CreditLedgerDTO[]>;

  // ─── 产品埋点：消费 token 动作的 PV / UV（ADR-005）──────────────────────────────
  /** 写入一条消费 token 动作事件（名称与 owner 由上层 analytics 模块传入） */
  insertAnalyticsEvent(input: AnalyticsEventInput): Promise<AnalyticsEventDTO>;
  /**
   * 按动作聚合 PV（次数）与 UV（去重 owner）：今日 / 区间（day >= sinceDay）/ 累计；
   * 仅统计 actions 内的事件名，overall 为跨动作去重后的合计。
   */
  getActionAnalytics(opts: {
    today: string;
    sinceDay: string;
    actions: readonly string[];
  }): Promise<ActionAnalyticsResult>;
  /** 清理早于 before 的埋点事件（retention，由 reaper 惰性调用） */
  pruneAnalyticsEvents(before: number): Promise<number>;

  ping(): Promise<void>;
}

export function dayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}
