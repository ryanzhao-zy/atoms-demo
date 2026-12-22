import type {
  AgentId,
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
  RunKind,
  RunStatus,
  ToolName,
  VersionDTO,
  VersionKind,
  VersionMetaDTO,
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
  /** 回收非终态超时项目：CAS → error(INTERRUPTED)。返回被回收的 (id, owner) 列表 */
  reapStaleProjects(staleBefore: number, now?: number): Promise<{ id: string; owner: string }[]>;
  /** 回收过期的待审批项目：plans.expires_at < now → 计划 expired，项目 CAS → error。返回被回收的 (id, owner) 列表 */
  expirePendingPlans(now?: number): Promise<{ id: string; owner: string }[]>;

  addMessage(input: AddMessageInput): Promise<MessageDTO>;
  listMessages(projectId: string): Promise<MessageDTO[]>;

  addVersion(input: AddVersionInput): Promise<VersionMetaDTO>;
  getVersion(id: string): Promise<VersionDTO | null>;
  getVersionMeta(id: string): Promise<VersionMetaDTO | null>;
  listVersions(projectId: string): Promise<VersionMetaDTO[]>;
  hasHealChild(versionId: string): Promise<boolean>;

  createPlan(input: CreatePlanInput): Promise<PlanDTO>;
  getPlan(id: string): Promise<PlanDTO | null>;
  getLatestPlan(projectId: string): Promise<PlanDTO | null>;
  listPlans(projectId: string): Promise<PlanDTO[]>;
  updatePlan(id: string, patch: UpdatePlanPatch): Promise<void>;
  supersedePlans(projectId: string): Promise<void>;

  addRun(input: AddRunInput): Promise<RunDTO>;
  listRuns(opts?: { limit?: number; projectId?: string; runId?: string }): Promise<RunDTO[]>;

  /** 准入 hold：day 计数 +1（不超过 limit）；返回是否成功与当前用量 */
  consumeQuota(owner: string, limitPerDay: number, now?: number): Promise<QuotaResult>;
  /** 返还一次配额（失败 / 取消 / 中断）；按 day 计数减 1（不低于 0） */
  refundQuota(owner: string, now?: number): Promise<void>;

  getIdempotency(owner: string, key: string): Promise<IdempotencyRecord | null>;
  /** 原子插入（唯一约束 owner+key）：插入成功返回 true；已存在返回 false */
  insertIdempotency(record: IdempotencyRecord): Promise<boolean>;
  /** 删除幂等记录（占位后请求失败时回滚，避免失败请求留下可重放的 200 响应） */
  deleteIdempotency(owner: string, key: string): Promise<void>;

  ping(): Promise<void>;
}

export function dayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}
