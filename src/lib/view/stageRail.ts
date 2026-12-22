import type { AgentId, ProjectStatus, TriageResult } from '../types.ts';
import { agentMeta } from './agents.ts';

/**
 * StageRail / LaunchSequence 的纯视图推导。
 * 输入是服务端状态 + 本轮 SSE 信号，输出是展示步骤（不含 DOM）。
 */

export type StageStepId =
  'understand' | 'plan' | 'blueprint' | 'approve' | 'build' | 'validate' | 'probe' | 'heal' | 'ready';

export type StageStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export interface StageStep {
  id: StageStepId;
  label: string;
  hint: string;
  agent?: AgentId;
  status: StageStepStatus;
  /** 进行中的活动文案（只有 running 有） */
  activity?: string;
}

export interface StageRailInput {
  status: ProjectStatus;
  flow: 'create' | 'edit';
  mode: 'review' | 'fast';
  triage?: TriageResult | null;
  hasPlan?: boolean;
  planApproved?: boolean;
  verifyStatic?: 'ok' | 'failed' | null;
  verifyProbe?: 'ok' | 'failed' | null;
  probeStarted?: boolean;
  healStarted?: boolean;
  healOk?: boolean | null;
  errorCode?: string | null;
}

const STEP_META: Record<StageStepId, { label: string; hint: string; agent?: AgentId }> = {
  understand: { label: '理解需求', hint: '主体 / 复杂度 / 角色', agent: 'mike' },
  plan: { label: '产品方案', hint: '标题 / 功能 / 交互要点', agent: 'emma' },
  blueprint: { label: '架构蓝图', hint: '页面 / 数据 / 交互蓝图', agent: 'bob' },
  approve: { label: '计划确认', hint: '等你拍板（可编辑）' },
  build: { label: '构建应用', hint: '单文件 HTML · 交互脚本', agent: 'alex' },
  validate: { label: '契约校验', hint: '9 项契约校验 + 截断检测' },
  probe: { label: '运行时自检', hint: '隐藏 iframe · 2.5s' },
  heal: { label: '自动修复', hint: '依据错误最小修复', agent: 'healer' },
  ready: { label: '已就绪', hint: '当前版本已保存' },
};

function baseStatus(id: StageStepId, input: StageRailInput): StageStepStatus {
  const { status, flow } = input;
  const createDone =
    flow === 'create' && (id === 'understand' || id === 'plan' || id === 'blueprint' || id === 'approve');

  switch (status) {
    case 'planning':
      if (id === 'understand') return input.triage ? 'done' : 'running';
      if (id === 'plan') return input.triage ? 'running' : 'pending';
      return 'pending';
    case 'awaiting_approval':
      if (id === 'understand' || id === 'plan' || id === 'blueprint') return 'done';
      if (id === 'approve') return 'running';
      return 'pending';
    case 'building':
      if (createDone) return 'done';
      if (id === 'build') return 'running';
      return 'pending';
    case 'verifying':
      if (createDone || id === 'build' || id === 'validate') return 'done';
      if (id === 'heal') return input.healOk === false ? 'failed' : 'done';
      if (id === 'probe') return 'running';
      return 'pending';
    case 'healing':
      if (createDone || id === 'build' || id === 'validate') return 'done';
      if (id === 'probe') return 'failed';
      if (id === 'heal') return 'running';
      return 'pending';
    case 'ready':
      if (id === 'heal') return input.healOk === false ? 'failed' : 'done';
      return 'done';
    case 'error':
      return 'pending';
    default:
      return 'pending';
  }
}

function activityFor(id: StageStepId, input: StageRailInput): string | undefined {
  switch (id) {
    case 'understand':
      return 'Mike 正在看你的想法…';
    case 'plan':
      return 'Emma 正在把想法写成一页纸…';
    case 'blueprint':
      return 'Bob 正在画页面和数据流…';
    case 'approve':
      return '等你拍板（可编辑）';
    case 'build':
      return input.flow === 'edit' ? 'Alex 正在按你的要求修改…' : 'Alex 正在搭界面，先搭骨架…';
    case 'validate':
      return '正在跑 9 项契约校验…';
    case 'probe':
      return input.healStarted && input.healOk === true ? 'Healer 已修复，重新自检中…' : '在真实浏览器里试跑 2.5 秒…';
    case 'heal':
      return 'Healer 正在修复运行时错误…';
    case 'ready':
      return '已完成';
    default:
      return undefined;
  }
}

export function deriveStageSteps(input: StageRailInput): StageStep[] {
  const hasBlueprint = Boolean(input.triage?.roles.some((r) => r.id === 'bob'));
  const ids: StageStepId[] = [];
  if (input.flow === 'create') {
    ids.push('understand', 'plan');
    if (hasBlueprint) ids.push('blueprint');
    if (input.mode === 'review') ids.push('approve');
  }
  ids.push('build', 'validate', 'probe');
  if (input.healStarted) ids.push('heal');
  ids.push('ready');

  const steps: StageStep[] = ids.map((id) => ({
    id,
    label: STEP_META[id].label,
    hint: STEP_META[id].hint,
    ...(STEP_META[id].agent ? { agent: STEP_META[id].agent } : {}),
    status: baseStatus(id, input),
  }));

  if (input.status === 'error') {
    const failId: StageStepId = input.healStarted
      ? input.healOk === false
        ? 'heal'
        : 'probe'
      : input.probeStarted
        ? 'probe'
        : input.verifyStatic === 'failed'
          ? 'validate'
          : input.hasPlan || input.planApproved
            ? 'build'
            : 'plan';
    let failed = false;
    for (const step of steps) {
      if (failed) {
        step.status = 'pending';
      } else if (step.id === failId) {
        step.status = 'failed';
        failed = true;
      } else {
        step.status = 'done';
      }
    }
    if (!failed && steps.length > 0) {
      steps[steps.length - 1]!.status = 'failed';
    }
  }

  return steps.map((step) => (step.status === 'running' ? { ...step, activity: activityFor(step.id, input) } : step));
}

/** 当前应展示的步骤：进行中 → 失败 → 最后一个已完成 → 第一个待办 */
export function currentStageStep(steps: readonly StageStep[]): StageStep | null {
  if (steps.length === 0) return null;
  const running = steps.find((s) => s.status === 'running');
  if (running) return running;
  const failed = steps.find((s) => s.status === 'failed');
  if (failed) return failed;
  const pending = steps.find((s) => s.status === 'pending');
  if (pending) return pending;
  return steps[steps.length - 1] ?? null;
}

export function isStageSettled(steps: readonly StageStep[]): boolean {
  return steps.length > 0 && steps.every((s) => s.status === 'done' || s.status === 'skipped');
}

export function isStageFailed(steps: readonly StageStep[]): boolean {
  return steps.some((s) => s.status === 'failed');
}

// ─── 首页 LaunchSequence ──────────────────────────────────────────────────────

export interface LaunchStep {
  id: string;
  label: string;
  agent?: AgentId;
  status: 'pending' | 'running' | 'done';
}

export interface LaunchInput {
  mode: 'review' | 'fast';
  triage: TriageResult | null;
  stages: { agent: AgentId; label: string; status: 'run' | 'done' }[];
  hasPlan: boolean;
}

export function deriveLaunchSteps(input: LaunchInput): LaunchStep[] {
  const stageOf = (id: AgentId) => input.stages.find((s) => s.agent === id);
  const steps: LaunchStep[] = [];

  const mike = stageOf('mike');
  const mikeStatus: LaunchStep['status'] = mike
    ? mike.status === 'done'
      ? 'done'
      : 'running'
    : input.triage
      ? 'done'
      : 'running';
  steps.push({ id: 'mike', label: '分诊组队', agent: 'mike', status: mikeStatus });

  const roleIds: AgentId[] = input.triage ? input.triage.roles.map((r) => r.id) : ['emma'];
  let runningAssigned = input.stages.some((s) => s.status === 'run');
  for (const id of roleIds) {
    if (id === 'mike' || id === 'alex' || id === 'healer') continue;
    const stage = stageOf(id);
    const meta = agentMeta(id);
    let status: LaunchStep['status'];
    if (stage) {
      status = stage.status === 'done' ? 'done' : 'running';
    } else if (input.hasPlan) {
      status = 'done';
    } else if (input.triage && !runningAssigned) {
      status = 'running';
      runningAssigned = true;
    } else {
      status = 'pending';
    }
    steps.push({ id: `role-${id}`, label: meta.role.split(' · ')[0] ?? meta.name, agent: id, status });
  }

  if (input.mode === 'review') {
    steps.push({ id: 'approve', label: '计划确认', status: input.hasPlan ? 'running' : 'pending' });
  }

  const alex = stageOf('alex');
  steps.push({
    id: 'build',
    label: '构建应用',
    agent: 'alex',
    status: alex ? (alex.status === 'done' ? 'done' : 'running') : 'pending',
  });
  steps.push({ id: 'verify', label: '自检就绪', status: 'pending' });
  return steps;
}
