import type {
  AgentId,
  MessageDTO,
  PlanDTO,
  ProjectDetailDTO,
  ProjectDTO,
  SSEEvent,
  TriageResult,
  VerifyIssue,
  VersionDTO,
  VersionMetaDTO,
} from '../types.ts';
import { AGENT_LABELS } from '../types.ts';
import { formatRunError } from './copy.ts';
import type { StageRailInput } from './stageRail.ts';

/**
 * 工作台视图状态机（纯函数，Node 可测；不碰 DOM / 网络）。
 * 服务端 7 状态机是事实源；这里把 DTO + SSE 事件归约成可渲染状态与本轮流程信号。
 */

export type RunKindUi = 'plan' | 'build' | 'edit' | 'heal' | 'probe' | 'chat';

export interface ActiveRunState {
  kind: RunKindUi;
  agent: AgentId | null;
  label: string;
  text: string;
}

export type FlowKind = 'create' | 'edit';

export interface WorkspaceFlow {
  kind: FlowKind;
  mode: 'review' | 'fast';
  triage: TriageResult | null;
  planApproved: boolean;
  verifyStatic: 'ok' | 'failed' | null;
  verifyProbe: 'ok' | 'failed' | null;
  /** 后端沙箱验收结论（stage=server）；null 表示本轮未做后端验收 */
  verifyServer: 'ok' | 'failed' | null;
  verifyIssues: VerifyIssue[];
  /** 运行时探测发现的问题（本端探测 / verify(probe)），供 HealCard / ProbeHud 展示 */
  probeIssues: VerifyIssue[];
  probeStarted: boolean;
  probeLocal: 'idle' | 'checking' | 'ok' | 'failed';
  /** 每次进入探测循环递增，用于 ProbeHud 重置本地状态 */
  probeTick: number;
  healStarted: boolean;
  healOk: boolean | null;
  /** 当前探测循环对应的候选版本 */
  probeVersionId: string | null;
  /** 自愈：修复前版本 / 修复后版本（供 HealCard「修复明细」diff） */
  healFromVersionId: string | null;
  healVersionId: string | null;
  errorCode: string | null;
  /** 最近一次 SSE error 帧携带的 traceId（= runId），用于跳转 /debug?trace= */
  errorTraceId: string | null;
}

export interface WorkspaceReveal {
  versionId: string;
  tick: number;
}

export interface WorkspaceState {
  project: ProjectDTO;
  messages: MessageDTO[];
  versions: VersionMetaDTO[];
  plans: PlanDTO[];
  previewVersionId: string | null;
  run: ActiveRunState | null;
  runError: string | null;
  flow: WorkspaceFlow;
  reveal: WorkspaceReveal | null;
}

export type WorkspaceAction =
  | { type: 'detail/loaded'; detail: ProjectDetailDTO }
  | { type: 'preview/select'; versionId: string | null }
  | { type: 'run/start'; kind: RunKindUi; agent: AgentId | null; label: string; flow: FlowKind }
  | { type: 'run/probe-start'; versionId: string }
  | { type: 'run/stage'; label: string; agent: AgentId }
  | { type: 'run/delta'; text: string }
  | { type: 'run/error'; message: string; code?: string; traceId?: string }
  | { type: 'run/cancelled' }
  | { type: 'run/end' }
  | { type: 'run/clear-error' }
  | { type: 'message/local'; message: MessageDTO }
  | { type: 'plan/apply-draft'; planId: string; plan: PlanDTO['plan'] }
  | { type: 'probe/checked'; ok: boolean; issues: VerifyIssue[] }
  | { type: 'sse'; event: SSEEvent };

const MAX_RUN_TEXT = 160_000;

function appendText(prev: string, add: string): string {
  const next = prev + add;
  return next.length > MAX_RUN_TEXT ? next.slice(next.length - MAX_RUN_TEXT) : next;
}

function toVersionMeta(version: VersionDTO | VersionMetaDTO): VersionMetaDTO {
  return {
    id: version.id,
    projectId: version.projectId,
    number: version.number,
    kind: version.kind,
    summary: version.summary,
    model: version.model,
    promptTokens: version.promptTokens,
    completionTokens: version.completionTokens,
    durationMs: version.durationMs,
    parentId: version.parentId,
    createdAt: version.createdAt,
  };
}

function initialFlow(detail: ProjectDetailDTO): WorkspaceFlow {
  const createFlow: FlowKind = detail.versions.length <= 1 ? 'create' : 'edit';
  return {
    kind: createFlow,
    mode: 'review',
    triage: null,
    planApproved: false,
    verifyStatic: null,
    verifyProbe: null,
    verifyServer: null,
    verifyIssues: [],
    probeIssues: [],
    probeStarted: false,
    probeLocal: 'idle',
    probeTick: 0,
    healStarted: false,
    healOk: null,
    probeVersionId: null,
    healFromVersionId: null,
    healVersionId: null,
    errorCode: null,
    errorTraceId: null,
  };
}

function defaultPreviewVersionId(detail: ProjectDetailDTO): string | null {
  const last = detail.versions[detail.versions.length - 1];
  return (
    detail.project.currentVersionId ??
    (detail.project.status === 'verifying' ? last?.id : undefined) ??
    last?.id ??
    null
  );
}

export function createWorkspaceState(initial: ProjectDetailDTO): WorkspaceState {
  return {
    project: initial.project,
    messages: initial.messages,
    versions: initial.versions,
    plans: initial.plans ?? [],
    previewVersionId: defaultPreviewVersionId(initial),
    run: null,
    runError: null,
    flow: initialFlow(initial),
    reveal: null,
  };
}

function upsertVersion(versions: VersionMetaDTO[], meta: VersionMetaDTO): VersionMetaDTO[] {
  const existing = versions.findIndex((v) => v.id === meta.id);
  const next = existing >= 0 ? versions.map((v, i) => (i === existing ? meta : v)) : [...versions, meta];
  return next.sort((a, b) => a.number - b.number);
}

function applyHealStage(run: ActiveRunState | null, agent: AgentId, label: string): ActiveRunState | null {
  if (!run) return run;
  return {
    ...run,
    label,
    agent,
    ...(agent === 'healer' ? { kind: 'heal' as const } : {}),
  };
}

function reduceSse(state: WorkspaceState, event: SSEEvent): WorkspaceState {
  switch (event.type) {
    case 'project':
      return state;
    case 'intent': {
      if (!state.run) return state;
      if (event.intent === 'edit') {
        return {
          ...state,
          run: { ...state.run, kind: 'edit', agent: 'editor', label: AGENT_LABELS.editor },
          project: { ...state.project, status: 'building' },
        };
      }
      return {
        ...state,
        run: { ...state.run, kind: 'chat', agent: 'mike', label: '项目助理' },
      };
    }
    case 'stage': {
      const run = applyHealStage(state.run, event.agent, event.label);
      const isHealer = event.agent === 'healer';
      const flow = isHealer
        ? {
            ...state.flow,
            healStarted: true,
            healFromVersionId: state.flow.healFromVersionId ?? state.flow.probeVersionId,
          }
        : state.flow;
      const project = isHealer ? { ...state.project, status: 'healing' as const } : state.project;
      return { ...state, run, flow, project };
    }
    case 'triage':
      return {
        ...state,
        flow: {
          ...state.flow,
          kind: 'create',
          triage: {
            complexity: event.complexity,
            roles: event.roles,
            skipped: event.skipped,
            summary: event.summary,
          },
        },
      };
    case 'plan_draft': {
      const existing = state.plans.find((p) => p.id === event.planId);
      let plans: PlanDTO[];
      if (existing) {
        plans = state.plans.map((p) => (p.id === event.planId ? { ...p, plan: event.plan, status: 'draft' } : p));
      } else {
        const nextVersion = state.plans.reduce((max, p) => Math.max(max, p.version), 0) + 1;
        plans = [
          ...state.plans,
          {
            id: event.planId,
            projectId: state.project.id,
            version: nextVersion,
            status: 'draft',
            plan: event.plan,
            editedByUser: false,
            createdAt: Date.now(),
            approvedAt: null,
            expiresAt: 0,
          },
        ];
      }
      return { ...state, plans, flow: { ...state.flow, planApproved: false } };
    }
    case 'plan_approved': {
      const nextStatus = event.edited ? ('edited' as const) : ('approved' as const);
      const approvedAt = Date.now();
      return {
        ...state,
        plans: state.plans.map((p) => (p.id === event.planId ? { ...p, status: nextStatus, approvedAt } : p)),
        flow: { ...state.flow, planApproved: true },
        project: { ...state.project, status: 'building' },
      };
    }
    case 'delta':
      return state.run ? { ...state, run: { ...state.run, text: appendText(state.run.text, event.text) } } : state;
    case 'verify': {
      if (event.stage === 'static') {
        return {
          ...state,
          flow: { ...state.flow, verifyStatic: event.ok ? 'ok' : 'failed', verifyIssues: event.issues },
        };
      }
      if (event.stage === 'server') {
        return {
          ...state,
          flow: { ...state.flow, verifyServer: event.ok ? 'ok' : 'failed' },
        };
      }
      return {
        ...state,
        flow: {
          ...state.flow,
          probeStarted: true,
          verifyProbe: event.ok ? 'ok' : 'failed',
          verifyIssues: event.issues,
          probeIssues: event.ok ? state.flow.probeIssues : event.issues,
        },
      };
    }
    case 'probe_request':
      return {
        ...state,
        previewVersionId: event.versionId,
        flow: { ...state.flow, probeStarted: true },
        project: { ...state.project, status: 'verifying' },
      };
    case 'heal':
      return { ...state, flow: { ...state.flow, healStarted: true, healOk: event.ok } };
    case 'version': {
      const meta = toVersionMeta(event.version);
      const versionId = meta.id;
      const reveal: WorkspaceReveal = { versionId, tick: (state.reveal?.tick ?? 0) + 1 };
      const flow =
        meta.kind === 'heal'
          ? {
              ...state.flow,
              healStarted: true,
              healOk: true,
              healVersionId: meta.id,
              healFromVersionId: state.flow.healFromVersionId ?? meta.parentId ?? state.flow.probeVersionId,
            }
          : state.flow;
      return {
        ...state,
        versions: upsertVersion(state.versions, meta),
        previewVersionId: versionId,
        reveal,
        flow,
      };
    }
    case 'error':
      return {
        ...state,
        runError: formatRunError(event.code, event.message),
        flow: { ...state.flow, errorCode: event.code, errorTraceId: event.traceId ?? null },
      };
    case 'done':
      return {
        ...state,
        project: {
          ...state.project,
          status: event.status,
          ...(event.status === 'ready' && event.versionId ? { currentVersionId: event.versionId } : {}),
        },
        ...(event.versionId ? { previewVersionId: event.versionId } : {}),
      };
    default:
      // 消费端忽略未知事件（ADR-002 前向兼容）
      return state;
  }
}

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case 'detail/loaded': {
      const detail = action.detail;
      const validPreview = Boolean(
        state.previewVersionId && detail.versions.some((v) => v.id === state.previewVersionId),
      );
      return {
        ...state,
        project: detail.project,
        messages: detail.messages,
        versions: detail.versions,
        plans: detail.plans ?? [],
        previewVersionId: validPreview ? state.previewVersionId : defaultPreviewVersionId(detail),
      };
    }
    case 'preview/select':
      return { ...state, previewVersionId: action.versionId };
    case 'run/start':
      return {
        ...state,
        run: { kind: action.kind, agent: action.agent, label: action.label, text: '' },
        runError: null,
        project: {
          ...state.project,
          status:
            action.kind === 'build' || action.kind === 'edit'
              ? 'building'
              : action.kind === 'plan'
                ? 'planning'
                : state.project.status,
        },
        flow: {
          ...state.flow,
          kind: action.flow,
          triage: action.kind === 'plan' ? null : state.flow.triage,
          planApproved: false,
          verifyStatic: null,
          verifyProbe: null,
          verifyIssues: [],
          probeIssues: [],
          probeStarted: false,
          probeLocal: 'idle',
          healStarted: false,
          healOk: null,
          probeVersionId: null,
          healFromVersionId: null,
          healVersionId: null,
          errorCode: null,
          errorTraceId: null,
        },
      };
    case 'run/probe-start':
      return {
        ...state,
        run: { kind: 'probe', agent: null, label: '运行时自检', text: '' },
        previewVersionId: action.versionId,
        project: { ...state.project, status: 'verifying' },
        flow: {
          ...state.flow,
          probeStarted: true,
          probeLocal: 'checking',
          probeTick: state.flow.probeTick + 1,
          probeVersionId: action.versionId,
          verifyProbe: null,
        },
      };
    case 'run/stage': {
      const run = applyHealStage(state.run, action.agent, action.label);
      const flow =
        action.agent === 'healer'
          ? {
              ...state.flow,
              healStarted: true,
              healFromVersionId: state.flow.healFromVersionId ?? state.flow.probeVersionId,
            }
          : state.flow;
      return { ...state, run, flow };
    }
    case 'run/delta':
      return state.run ? { ...state, run: { ...state.run, text: appendText(state.run.text, action.text) } } : state;
    case 'run/error':
      return {
        ...state,
        runError: formatRunError(action.code, action.message),
        flow: {
          ...state.flow,
          errorCode: action.code ?? state.flow.errorCode,
          errorTraceId: action.traceId ?? null,
        },
      };
    case 'run/end':
      return { ...state, run: null };
    case 'run/cancelled':
      return {
        ...state,
        runError: formatRunError('CANCELLED', '已取消本次生成'),
        flow: { ...state.flow, errorCode: 'CANCELLED', errorTraceId: null },
      };
    case 'run/clear-error':
      return { ...state, runError: null };
    case 'message/local':
      return { ...state, messages: [...state.messages, action.message] };
    case 'plan/apply-draft':
      return {
        ...state,
        plans: state.plans.map((p) => (p.id === action.planId ? { ...p, plan: action.plan } : p)),
      };
    case 'probe/checked':
      return {
        ...state,
        flow: {
          ...state.flow,
          probeLocal: action.ok ? 'ok' : 'failed',
          probeIssues: action.ok ? state.flow.probeIssues : action.issues,
        },
      };
    case 'sse':
      return reduceSse(state, action.event);
    default:
      return state;
  }
}

export function selectLatestPlan(state: WorkspaceState): PlanDTO | null {
  return state.plans.length > 0 ? (state.plans[state.plans.length - 1] ?? null) : null;
}

/** 是否处于「等待用户确认计划」的可编辑状态（有运行在进行时收起为只读 / 收据） */
export function selectAwaitingApproval(state: WorkspaceState): boolean {
  const plan = selectLatestPlan(state);
  return (
    state.project.status === 'awaiting_approval' &&
    plan?.status === 'draft' &&
    !state.flow.planApproved &&
    state.run === null
  );
}

export type ProbeHudPhase = 'checking' | 'ok' | 'failed' | 'healing' | 'blocked';

export interface ProbeHudView {
  phase: ProbeHudPhase | null;
  recheck: boolean;
  issues: VerifyIssue[];
}

/** 由工作台状态推导预览舞台上的探测 HUD 阶段（纯函数） */
export function deriveProbeHud(state: WorkspaceState): ProbeHudView {
  const { flow, run, project } = state;
  const issues = flow.probeIssues;
  if (flow.healStarted) {
    if (flow.healOk === false) return { phase: 'blocked', recheck: false, issues };
    if (flow.healOk == null) return { phase: 'healing', recheck: false, issues };
    if (flow.verifyProbe === 'ok' || (flow.probeLocal === 'ok' && project.status === 'ready')) {
      return { phase: 'ok', recheck: true, issues };
    }
    return { phase: 'checking', recheck: true, issues };
  }
  if (flow.probeLocal === 'failed' || flow.verifyProbe === 'failed') {
    return { phase: 'failed', recheck: false, issues };
  }
  if (flow.probeLocal === 'ok' || flow.verifyProbe === 'ok') {
    return { phase: 'ok', recheck: false, issues };
  }
  if (run?.kind === 'probe' || flow.probeLocal === 'checking' || project.status === 'verifying') {
    return { phase: 'checking', recheck: false, issues };
  }
  return { phase: null, recheck: false, issues };
}

export type HealCardPhase = 'healing' | 'rechecking' | 'healed' | 'blocked';

/** 由工作台状态推导 Healer 修复卡阶段；未发生自愈返回 null */
export function deriveHealPhase(state: WorkspaceState): HealCardPhase | null {
  const { flow, project } = state;
  if (!flow.healStarted) return null;
  if (flow.healOk === false) return 'blocked';
  if (flow.healOk == null) return 'healing';
  if (flow.verifyProbe === 'ok' || (project.status === 'ready' && flow.probeLocal === 'ok')) return 'healed';
  return 'rechecking';
}

/** Healer 修复明细的 diff 目标（仅当修复前后版本都存在时可用） */
export function healDiffTarget(state: WorkspaceState): { fromId: string; toId: string } | null {
  const { healFromVersionId, healVersionId } = state.flow;
  if (!healFromVersionId || !healVersionId || healFromVersionId === healVersionId) return null;
  const hasFrom = state.versions.some((v) => v.id === healFromVersionId);
  const hasTo = state.versions.some((v) => v.id === healVersionId);
  if (!hasFrom || !hasTo) return null;
  return { fromId: healFromVersionId, toId: healVersionId };
}

export function stageInputFromState(state: WorkspaceState): StageRailInput {
  return {
    status: state.project.status,
    flow: state.flow.kind,
    mode: state.flow.mode,
    triage: state.flow.triage,
    hasPlan: state.plans.length > 0,
    planApproved: state.flow.planApproved,
    verifyStatic: state.flow.verifyStatic,
    verifyProbe: state.flow.verifyProbe,
    probeStarted: state.flow.probeStarted,
    healStarted: state.flow.healStarted,
    healOk: state.flow.healOk,
    errorCode: state.flow.errorCode,
  };
}
