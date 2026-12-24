import type {
  SSEEvent,
  MessageDTO,
  PlanDTO,
  Plan,
  ProjectDTO,
  ProjectStatus,
  TriageResult,
  VerifyIssue,
  VersionDTO,
  VersionMetaDTO,
} from '../types.ts';
import { AGENT_LABELS, sseEvent } from '../types.ts';
import { getStore } from '../store/index.ts';
import { getProvider } from '../llm/models.ts';
import { AGENT_POLICY, llmMaxOutputTokens } from '../contracts/policy.ts';
import { fallbackTriage, parseBlueprint, parsePlan, parseTriage } from '../contracts/validate.ts';
import { callLLM, recordToolRun, type Deps } from './runs.ts';
import { buildChatContext, parseRefinedRequirement } from './chat.ts';
import { recordTokenAction } from '../analytics/index.ts';
import { sandboxProfile, verifyArtifact } from '../sandbox/index.ts';
import type { SandboxVerdict } from '../sandbox/types.ts';
import type { VersionVerification } from '../types.ts';
import { issueFixHints, issuesToMessage, validateArtifactStatic } from '../verify.ts';
import { AppError, isRetryable, toErrorCode, toErrorMessage, truncate } from '../errors.ts';
import {
  BOB_SYSTEM,
  BUILDER_SYSTEM,
  EDIT_SYSTEM,
  EMMA_SYSTEM,
  HEAL_SYSTEM,
  MIKE_SYSTEM,
  REFINE_SYSTEM,
  buildUserMessage,
  editUserMessage,
  healUserMessage,
  refineUserMessage,
} from '../llm/prompts.ts';

export type Emit = (event: SSEEvent) => void;

export type { Deps } from './runs.ts';

export function getDeps(): Deps {
  return { store: getStore(), provider: getProvider().provider };
}

export function send(emit: Emit, event: Record<string, unknown> & { type: string }): void {
  emit(sseEvent(event as unknown as Omit<SSEEvent, 'v' | 'ts'>));
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || (err as { code?: string }).code === 'CANCELLED' || err.message === '请求已取消')
  );
}

// ─── 失败收口：CAS（active_run_id = runId）→ ready/error；error 时返还配额一次 ────────

export async function finalizeFailure(
  deps: Deps,
  projectId: string,
  runId: string,
  err: unknown,
  emit: Emit,
): Promise<ProjectStatus> {
  const fresh = await deps.store.getProject(projectId);
  const code = toErrorCode(err);
  const message = toErrorMessage(err);
  const hasVersion = Boolean(fresh?.currentVersionId);
  const target: ProjectStatus = hasVersion ? 'ready' : 'error';
  const ok = await deps.store
    .casUpdateProject(projectId, { activeRunId: runId }, { status: target, activeRunId: null })
    .catch(() => false);
  if (ok && target === 'error' && fresh) {
    await deps.store.refundQuota(fresh.owner).catch(() => {});
  }
  await deps.store
    .addMessage({ projectId, role: 'assistant', kind: 'result', content: `失败（${code}）：${truncate(message, 120)}` })
    .catch(() => {});
  send(emit, { type: 'error', code, message, retryable: isRetryable(code), traceId: runId });
  send(emit, { type: 'done', projectId, status: target, versionId: fresh?.currentVersionId ?? undefined });
  return target;
}

// ─── 生成 + 确定性校验 + 至多 1 次模型修复（静态重试）──────────────────────────────

interface GenerateOpts {
  deps: Deps;
  projectId: string;
  runId: string;
  agent: 'alex' | 'editor' | 'healer';
  basePurpose: 'build' | 'edit' | 'heal';
  systemPrompt: string;
  userContent: string;
  signal: AbortSignal;
  emit: Emit;
  meta?: Record<string, unknown>;
}

interface GeneratedArtifact {
  html: string;
  /** 多文件产物源码（可选）：模型输出 ```project 工程时给出，单 HTML 时为 null */
  files: Record<string, string> | null;
  model: string;
  promptTokens: number;
  completionTokens: number;
  durationMs: number;
  ttftMs: number;
  retries: number;
}

async function generateWithVerify(opts: GenerateOpts): Promise<GeneratedArtifact> {
  const { deps, projectId, runId, agent, signal, emit } = opts;
  const startedAt = Date.now();
  let promptTokens = 0;
  let completionTokens = 0;
  let model = '';
  let ttftMs = 0;

  let res = await callLLM({
    deps,
    projectId,
    runId,
    agent,
    modelRole: 'coder',
    purpose: opts.basePurpose,
    messages: [
      { role: 'system', content: opts.systemPrompt },
      { role: 'user', content: opts.userContent },
    ],
    maxOutputTokens: llmMaxOutputTokens(),
    signal,
    onDelta: (text) => send(emit, { type: 'delta', agent, text }),
    meta: opts.meta,
  });
  promptTokens += res.promptTokens;
  completionTokens += res.completionTokens;
  model = res.model;
  ttftMs = res.ttftMs;

  for (let attempt = 0; ; attempt++) {
    const validateStart = Date.now();
    const validation = await validateArtifactStatic(res.text);
    await recordToolRun({
      deps,
      projectId,
      runId,
      kind: 'validate',
      tool: 'html.validate',
      ok: validation.report.ok,
      durationMs: Date.now() - validateStart,
      agent,
      errorCode: validation.report.ok
        ? null
        : (validation.report.issues.find((i) => i.severity === 'blocker')?.code ?? 'VALIDATION_FAILED'),
      meta: { stage: 'static', attempt, issues: validation.report.issues.map((i) => i.code) },
    });
    send(emit, { type: 'verify', stage: 'static', ok: validation.report.ok, issues: validation.report.issues });

    if (validation.report.ok && validation.html) {
      return {
        html: validation.html,
        files: validation.files,
        model,
        promptTokens,
        completionTokens,
        durationMs: Date.now() - startedAt,
        ttftMs,
        retries: attempt,
      };
    }

    const blockers = validation.report.issues.filter((i) => i.severity === 'blocker');
    if (attempt >= AGENT_POLICY.staticRetriesPerVersion) {
      throw new AppError(
        `产物校验未通过：${issuesToMessage(blockers.length ? blockers : validation.report.issues)}`,
        'RETRY_EXHAUSTED',
      );
    }
    // 把 VerifyReport 回灌给模型，由模型决定修复（次数由 harness 封顶）。
    // 除问题清单外附加按错误码生成的修复指引，避免模型重复同一失败路线（如 CDN 版 React 壳）。
    // 多文件工程优先回灌源码；单 HTML 回灌归一化文档或截断原文。
    res = await callLLM({
      deps,
      projectId,
      runId,
      agent,
      modelRole: 'coder',
      purpose: 'heal',
      messages: [
        { role: 'system', content: HEAL_SYSTEM },
        {
          role: 'user',
          content: healUserMessage(
            validation.html ?? truncate(res.text, 12000),
            {
              message: `静态校验未通过：\n${issuesToMessage(blockers.length ? blockers : validation.report.issues)}${issueFixHints(blockers)}`,
            },
            validation.files,
          ),
        },
      ],
      maxOutputTokens: llmMaxOutputTokens(),
      signal,
      onDelta: (text) => send(emit, { type: 'delta', agent, text }),
      meta: { ...(opts.meta ?? {}), step: 'static-retry', attempt: attempt + 1 },
    });
    promptTokens += res.promptTokens;
    completionTokens += res.completionTokens;
    model = res.model;
  }
}

// ─── 请求 1：规划（Mike 分诊 → Emma 计划 → Bob 蓝图? → 审批门 / fast 直通构建）────────────

export interface PlanningOpts {
  project: ProjectDTO;
  prompt: string;
  mode: 'review' | 'fast';
  runId: string;
  /** 重规划重试（/retry）时用户消息已在历史里，不再重复写入 messages */
  skipPromptMessage?: boolean;
}

export async function runPlanning(deps: Deps, opts: PlanningOpts, emit: Emit, signal: AbortSignal): Promise<void> {
  const { project, prompt, mode, runId } = opts;
  const projectId = project.id;
  try {
    if (!opts.skipPromptMessage) {
      await deps.store.addMessage({ projectId, role: 'user', kind: 'prompt', content: prompt }).catch(() => {});
    }

    // 1) Mike 分诊
    send(emit, { type: 'stage', agent: 'mike', status: 'start', label: AGENT_LABELS.mike });
    let triage: TriageResult;
    try {
      const r = await callLLM({
        deps,
        projectId,
        runId,
        agent: 'mike',
        modelRole: 'fast',
        purpose: 'triage',
        messages: [
          { role: 'system', content: MIKE_SYSTEM },
          { role: 'user', content: `用户需求：${prompt}` },
        ],
        maxOutputTokens: 600,
        signal,
        meta: { step: 'triage' },
      });
      triage = parseTriage(r.text);
    } catch (err) {
      if (isAbortError(err)) throw err;
      triage = fallbackTriage();
    }
    send(emit, {
      type: 'triage',
      complexity: triage.complexity,
      roles: triage.roles,
      skipped: triage.skipped,
      summary: triage.summary,
    });
    send(emit, { type: 'stage', agent: 'mike', status: 'done', label: AGENT_LABELS.mike });

    // 2) Emma 计划
    send(emit, { type: 'stage', agent: 'emma', status: 'start', label: AGENT_LABELS.emma });
    const planRes = await callLLM({
      deps,
      projectId,
      runId,
      agent: 'emma',
      modelRole: 'fast',
      purpose: 'plan',
      messages: [
        { role: 'system', content: EMMA_SYSTEM },
        { role: 'user', content: `用户需求：${prompt}` },
      ],
      maxOutputTokens: 800,
      signal,
      meta: { step: 'plan' },
    });
    const plan: Plan = parsePlan(planRes.text, prompt);
    send(emit, { type: 'stage', agent: 'emma', status: 'done', label: AGENT_LABELS.emma });

    // 3) Bob 架构蓝图（按需：roles 含 bob）
    if (triage.roles.some((r) => r.id === 'bob')) {
      send(emit, { type: 'stage', agent: 'bob', status: 'start', label: AGENT_LABELS.bob });
      try {
        const bpRes = await callLLM({
          deps,
          projectId,
          runId,
          agent: 'bob',
          modelRole: 'fast',
          purpose: 'blueprint',
          messages: [
            { role: 'system', content: BOB_SYSTEM },
            { role: 'user', content: `用户需求：${prompt}\n\n产品计划：\n${JSON.stringify(plan)}` },
          ],
          maxOutputTokens: 1200,
          signal,
          meta: { step: 'blueprint' },
        });
        const bp = parseBlueprint(bpRes.text);
        if (bp) plan.blueprint = bp;
      } catch (err) {
        if (isAbortError(err)) throw err;
        // 蓝图失败不阻塞：丢弃蓝图
      }
      send(emit, { type: 'stage', agent: 'bob', status: 'done', label: AGENT_LABELS.bob });
    }

    // 4) 计划落库（plans 版本化）
    await deps.store.supersedePlans(projectId);
    const planDto: PlanDTO = await deps.store.createPlan({
      projectId,
      plan,
      expiresAt: Date.now() + AGENT_POLICY.planTtlMs,
    });

    if (mode === 'fast') {
      await deps.store.updatePlan(planDto.id, { status: 'approved', approvedAt: Date.now() });
      const ok = await deps.store.casUpdateProject(
        projectId,
        { status: 'planning', activeRunId: runId },
        { status: 'building', title: plan.title },
      );
      if (!ok) throw new AppError('状态冲突：项目状态已变化', 'STATE_CONFLICT');
      send(emit, { type: 'plan_draft', planId: planDto.id, plan, status: 'draft' });
      send(emit, { type: 'plan_approved', planId: planDto.id, edited: false, auto: true });
      await runBuild(
        deps,
        { project: { ...project, title: plan.title }, prompt, plan, planId: planDto.id, runId },
        emit,
        signal,
      );
      return;
    }

    const ok = await deps.store.casUpdateProject(
      projectId,
      { status: 'planning', activeRunId: runId },
      { status: 'awaiting_approval', activeRunId: null, title: plan.title },
    );
    if (!ok) throw new AppError('状态冲突：项目状态已变化', 'STATE_CONFLICT');
    send(emit, { type: 'plan_draft', planId: planDto.id, plan, status: 'draft' });
    send(emit, { type: 'done', projectId, status: 'awaiting_approval' });
  } catch (err) {
    await finalizeFailure(deps, projectId, runId, err, emit);
  }
}

// ─── 构建（Alex）：生成 → 校验（≤1 次模型修复）→ 快照候选版本 → verifying + probe_request ──

export interface BuildOpts {
  project: ProjectDTO;
  prompt: string;
  plan: Plan;
  planId: string;
  runId: string;
}

// ─── 服务端沙箱验收（后端独立执行产物并留证；引擎不可用时降级打标，不冒充已验收）───────

function toVerification(v: SandboxVerdict, ranAt: number): VersionVerification {
  return {
    verifiedBy: v.verifiedBy,
    engine: v.engine,
    ok: v.ok,
    authoritative: v.authoritative,
    issues: v.issues,
    durationMs: v.durationMs,
    degraded: v.degraded,
    evidence: v.evidence,
    ranAt,
  };
}

const EMPTY_EVIDENCE = {
  runtime: 'unknown',
  blockedRequests: 0,
  consoleErrors: 0,
  pageErrors: 0,
  longTasks: 0,
  maxLongTaskMs: 0,
  overflowX: 0,
  clicksTested: 0,
  clicksChanged: 0,
  shots: [],
};

/**
 * 对候选版本做一次后端沙箱验收：写 versions.verify_json + runs(kind='verify') + SSE verify(stage='server')。
 * 返回需要在 probe_request 之前交给调用方的结论；任何引擎故障都降级为「未权威验收」，不让交付链路断掉。
 */
async function serverVerifyCandidate(
  deps: Deps,
  opts: { projectId: string; runId: string; candidateId: string; html: string },
  emit: Emit,
): Promise<SandboxVerdict> {
  const { projectId, runId, candidateId } = opts;
  const started = Date.now();
  let verdict: SandboxVerdict;
  try {
    verdict = await verifyArtifact(opts.html, sandboxProfile());
  } catch (err) {
    verdict = {
      ok: true,
      issues: [],
      authoritative: false,
      verifiedBy: 'none',
      engine: 'mock',
      durationMs: Date.now() - started,
      degraded: `后端沙箱不可用：${toErrorMessage(err)}`,
      evidence: EMPTY_EVIDENCE,
    };
  }
  await recordToolRun({
    deps,
    projectId,
    runId,
    kind: 'verify',
    tool: 'runtime.probe',
    ok: verdict.ok,
    durationMs: Date.now() - started,
    errorCode: verdict.ok || !verdict.authoritative ? null : 'VALIDATION_FAILED',
    meta: {
      step: 'server-verify',
      engine: verdict.engine,
      authoritative: verdict.authoritative,
      issues: verdict.issues.map((i) => i.code).slice(0, 6),
      blockedRequests: verdict.evidence.blockedRequests,
      overflowX: verdict.evidence.overflowX,
    },
  });
  await deps.store.setVersionVerification(candidateId, toVerification(verdict, Date.now())).catch(() => false);
  send(emit, { type: 'verify', stage: 'server', ok: verdict.ok, issues: verdict.issues });
  return verdict;
}

/** 权威验收失败：收敛为 error（可用 /retry 一键重试），不发 probe_request、不冒充通过 */
async function failServerVerify(
  deps: Deps,
  projectId: string,
  runId: string,
  verdict: SandboxVerdict,
  emit: Emit,
): Promise<void> {
  const blockers = verdict.issues.filter((i) => i.severity === 'blocker');
  const detail = issuesToMessage(blockers.length ? blockers : verdict.issues) || '后端沙箱验收未通过';
  const fresh = await deps.store.getProject(projectId);
  const hasPrev = Boolean(fresh?.currentVersionId);
  const updated = await deps.store
    .casUpdateProject(projectId, { status: 'verifying', activeRunId: runId }, { status: 'error', activeRunId: null })
    .catch(() => false);
  if (updated && !hasPrev && fresh) await deps.store.refundQuota(fresh.owner).catch(() => {});
  await deps.store
    .addMessage({
      projectId,
      role: 'assistant',
      kind: 'result',
      content: `后端沙箱验收未通过：${truncate(detail, 160)}`,
    })
    .catch(() => {});
  send(emit, {
    type: 'error',
    code: 'VALIDATION_FAILED',
    message: `后端沙箱验收未通过：${truncate(detail, 240)}`,
    retryable: true,
    traceId: runId,
  });
  send(emit, {
    type: 'done',
    projectId,
    status: 'error',
    versionId: hasPrev ? (fresh?.currentVersionId ?? undefined) : undefined,
  });
}

export async function runBuild(deps: Deps, opts: BuildOpts, emit: Emit, signal: AbortSignal): Promise<void> {
  const { project, prompt, plan, runId } = opts;
  const projectId = project.id;
  try {
    send(emit, { type: 'stage', agent: 'alex', status: 'start', label: AGENT_LABELS.alex });
    const art = await generateWithVerify({
      deps,
      projectId,
      runId,
      agent: 'alex',
      basePurpose: 'build',
      systemPrompt: BUILDER_SYSTEM,
      userContent: buildUserMessage(prompt, plan),
      signal,
      emit,
      meta: { step: 'build' },
    });
    send(emit, { type: 'stage', agent: 'alex', status: 'done', label: AGENT_LABELS.alex });

    const candidate = await deps.store.addVersion({
      projectId,
      kind: 'initial',
      html: art.html,
      files: art.files,
      summary: plan.summary || '初始版本',
      plan,
      model: art.model,
      promptTokens: art.promptTokens,
      completionTokens: art.completionTokens,
      durationMs: art.durationMs,
      parentId: project.currentVersionId ?? null,
    });

    const ok = await deps.store.casUpdateProject(
      projectId,
      { status: 'building', activeRunId: runId },
      { status: 'verifying' },
    );
    if (!ok) throw new AppError('状态冲突：项目状态已变化', 'STATE_CONFLICT');

    const serverVerdict = await serverVerifyCandidate(
      deps,
      { projectId, runId, candidateId: candidate.id, html: art.html },
      emit,
    );
    if (!serverVerdict.ok && serverVerdict.authoritative) {
      await failServerVerify(deps, projectId, runId, serverVerdict, emit);
      return;
    }
    send(emit, { type: 'probe_request', versionId: candidate.id, windowMs: AGENT_POLICY.probeWindowMs });
    send(emit, { type: 'done', projectId, status: 'verifying', versionId: candidate.id });
  } catch (err) {
    await finalizeFailure(deps, projectId, runId, err, emit);
  }
}

// ─── 重规划（replan）：重新生成计划并停在审批门 ──────────────────────────────────────

export interface ReplanOpts {
  project: ProjectDTO;
  prompt: string;
  runId: string;
}

export async function runReplan(deps: Deps, opts: ReplanOpts, emit: Emit, signal: AbortSignal): Promise<void> {
  const { project, prompt, runId } = opts;
  const projectId = project.id;
  try {
    send(emit, { type: 'stage', agent: 'emma', status: 'start', label: AGENT_LABELS.emma });
    const planRes = await callLLM({
      deps,
      projectId,
      runId,
      agent: 'emma',
      modelRole: 'fast',
      purpose: 'plan',
      messages: [
        { role: 'system', content: EMMA_SYSTEM },
        { role: 'user', content: `用户需求：${prompt}\n\n请重新规划一个不同的方案。` },
      ],
      maxOutputTokens: 800,
      signal,
      meta: { step: 'replan' },
    });
    const plan = parsePlan(planRes.text, prompt);
    send(emit, { type: 'stage', agent: 'emma', status: 'done', label: AGENT_LABELS.emma });

    await deps.store.supersedePlans(projectId);
    const planDto = await deps.store.createPlan({ projectId, plan, expiresAt: Date.now() + AGENT_POLICY.planTtlMs });
    const ok = await deps.store.casUpdateProject(
      projectId,
      { status: 'planning', activeRunId: runId },
      { status: 'awaiting_approval', activeRunId: null, title: plan.title },
    );
    if (!ok) throw new AppError('状态冲突：项目状态已变化', 'STATE_CONFLICT');
    send(emit, { type: 'plan_draft', planId: planDto.id, plan, status: 'draft' });
    send(emit, { type: 'done', projectId, status: 'awaiting_approval' });
  } catch (err) {
    await finalizeFailure(deps, projectId, runId, err, emit);
  }
}

// ─── 迭代（editor）：基于当前版本 HTML + 修改要求 → 新版本 → verifying ────────────────

export interface EditOpts {
  project: ProjectDTO;
  current: VersionDTO;
  instruction: string;
  runId: string;
}

/**
 * Mike 迭代诉求提炼：用户反馈常是含糊现象描述（「没对齐」「挤在一起」甚至带错别字 / 噪声词），
 * 直接把原话甩给 coder 容易修不到根因。这里用 fast 模型结合应用上下文（计划 + 当前版本源码摘要）
 * 提炼成 1–3 条具体改动指令；提炼 run（kind=refine）落库可在 trace 中核对。
 * 尽力而为：提炼失败 / 输出为空 / 判定无诉求时回退用户原话，不阻塞迭代。
 */
async function refineIterationRequirement(
  deps: Deps,
  opts: { project: ProjectDTO; current: VersionDTO; instruction: string; runId: string; signal: AbortSignal },
): Promise<{ refined: string; source: 'llm' | 'fallback' }> {
  const { project, current, instruction, runId, signal } = opts;
  try {
    const [plan, history] = await Promise.all([
      deps.store.getLatestPlan(project.id).catch(() => null),
      deps.store.listMessages(project.id).catch(() => [] as MessageDTO[]),
    ]);
    const contextBlock = buildChatContext({
      project,
      plan,
      version: current,
      messages: history,
      question: instruction,
      maxHtmlChars: 6000,
      maxHistory: 4,
    });
    const res = await callLLM({
      deps,
      projectId: project.id,
      runId,
      agent: 'mike',
      modelRole: 'fast',
      purpose: 'refine',
      messages: [
        { role: 'system', content: REFINE_SYSTEM },
        { role: 'user', content: refineUserMessage(instruction, contextBlock) },
      ],
      maxOutputTokens: 400,
      signal,
      meta: { step: 'refine', instruction: instruction.slice(0, 160) },
    });
    const refined = parseRefinedRequirement(res.text);
    if (!refined || refined.includes('无明确改动诉求')) return { refined: '', source: 'fallback' };
    return { refined, source: 'llm' };
  } catch (err) {
    if (isAbortError(err)) throw err;
    return { refined: '', source: 'fallback' };
  }
}

export async function runEdit(deps: Deps, opts: EditOpts, emit: Emit, signal: AbortSignal): Promise<void> {
  const { project, current, instruction, runId } = opts;
  const projectId = project.id;
  try {
    send(emit, { type: 'stage', agent: 'editor', status: 'start', label: AGENT_LABELS.editor });
    const { refined, source } = await refineIterationRequirement(deps, {
      project,
      current,
      instruction,
      runId,
      signal,
    });
    // 提炼结果与原话一起进入 coder 上下文：原话保真、提炼负责可执行
    const editorInstruction = refined
      ? `${instruction}\n\n（Mike 提炼后的改动要求，请逐条落实：\n${refined}\n）`
      : instruction;
    const art = await generateWithVerify({
      deps,
      projectId,
      runId,
      agent: 'editor',
      basePurpose: 'edit',
      systemPrompt: EDIT_SYSTEM,
      userContent: editUserMessage(current.html, editorInstruction, current.files),
      signal,
      emit,
      meta: {
        step: 'edit',
        requirementSource: source,
        ...(refined ? { refinedRequirement: refined.slice(0, 200) } : {}),
      },
    });
    send(emit, { type: 'stage', agent: 'editor', status: 'done', label: AGENT_LABELS.editor });

    const candidate = await deps.store.addVersion({
      projectId,
      kind: 'edit',
      html: art.html,
      files: art.files,
      summary: `已更新：${truncate(instruction, 26)}`,
      model: art.model,
      promptTokens: art.promptTokens,
      completionTokens: art.completionTokens,
      durationMs: art.durationMs,
      parentId: current.id,
    });

    const ok = await deps.store.casUpdateProject(
      projectId,
      { status: 'building', activeRunId: runId },
      { status: 'verifying' },
    );
    if (!ok) throw new AppError('状态冲突：项目状态已变化', 'STATE_CONFLICT');

    const serverVerdict = await serverVerifyCandidate(
      deps,
      { projectId, runId, candidateId: candidate.id, html: art.html },
      emit,
    );
    if (!serverVerdict.ok && serverVerdict.authoritative) {
      await failServerVerify(deps, projectId, runId, serverVerdict, emit);
      return;
    }
    send(emit, { type: 'probe_request', versionId: candidate.id, windowMs: AGENT_POLICY.probeWindowMs });
    send(emit, { type: 'done', projectId, status: 'verifying', versionId: candidate.id });
  } catch (err) {
    await finalizeFailure(deps, projectId, runId, err, emit);
  }
}

// ─── 探测结果闭环（POST /probe）：ok → ready；runtime-error → 自愈 → 再探测 ─────────────

export interface ProbeResultOpts {
  project: ProjectDTO;
  candidate: VersionMetaDTO;
  ok: boolean;
  issues: VerifyIssue[];
  runId: string;
}

export async function runProbeResult(
  deps: Deps,
  opts: ProbeResultOpts,
  emit: Emit,
  signal: AbortSignal,
): Promise<void> {
  const { project, candidate, ok, issues, runId } = opts;
  const projectId = project.id;
  const probeStart = Date.now();
  await recordToolRun({
    deps,
    projectId,
    runId,
    kind: 'probe',
    tool: 'runtime.probe',
    ok,
    durationMs: 0,
    meta: {
      versionId: candidate.id,
      ok,
      issues: issues.map((i) => i.code || i.message).slice(0, 5),
      waitedMs: probeStart - project.updatedAt,
    },
  });
  send(emit, { type: 'verify', stage: 'probe', ok, issues });

  if (ok) {
    try {
      const updated = await deps.store.casUpdateProject(
        projectId,
        { status: 'verifying', activeRunId: runId },
        { status: 'ready', currentVersionId: candidate.id, activeRunId: null },
      );
      if (!updated) throw new AppError('状态冲突：项目状态已变化', 'STATE_CONFLICT');
      const full = await deps.store.getVersion(candidate.id);
      const summaryMsg =
        candidate.kind === 'initial'
          ? `已生成 v${candidate.number} · ${project.title}`
          : candidate.kind === 'edit'
            ? `已更新为 v${candidate.number}`
            : `已自动修复为 v${candidate.number}`;
      await deps.store
        .addMessage({ projectId, role: 'assistant', kind: 'result', content: summaryMsg, versionId: candidate.id })
        .catch(() => {});
      if (full) send(emit, { type: 'version', version: full });
      send(emit, { type: 'done', projectId, status: 'ready', versionId: candidate.id });
    } catch (err) {
      await finalizeFailure(deps, projectId, runId, err, emit);
    }
    return;
  }

  // 探测到运行时错误：先判断自愈预算（每版本 ≤1 次；heal 版本不再自愈）
  const errorsText = issuesToMessage(issues.filter((i) => i.severity !== 'warning')) || '浏览器运行时错误';
  const budgetExhausted = candidate.kind === 'heal' || (await deps.store.hasHealChild(candidate.id));
  if (budgetExhausted) {
    const fresh = await deps.store.getProject(projectId);
    const hasPrev = Boolean(fresh?.currentVersionId);
    const target: ProjectStatus = hasPrev ? 'ready' : 'error';
    const updated = await deps.store.casUpdateProject(
      projectId,
      { status: 'verifying', activeRunId: runId },
      { status: target, activeRunId: null },
    );
    if (updated && target === 'error' && fresh) await deps.store.refundQuota(fresh.owner).catch(() => {});
    await deps.store
      .addMessage({
        projectId,
        role: 'assistant',
        kind: 'result',
        content: hasPrev
          ? `自检未通过：${truncate(errorsText, 80)}（已保留上一版本）`
          : `自检未通过：${truncate(errorsText, 80)}`,
      })
      .catch(() => {});
    send(emit, { type: 'heal', trigger: 'probe', attempt: 1, ok: false });
    send(emit, {
      type: 'error',
      code: 'HEAL_BUDGET_EXHAUSTED',
      message: '自检未通过，已达自愈上限（每版本最多修复 1 次）',
      retryable: false,
      traceId: runId,
    });
    send(emit, { type: 'done', projectId, status: target, versionId: fresh?.currentVersionId ?? undefined });
    return;
  }

  let healingStarted = false;
  try {
    const moved = await deps.store.casUpdateProject(
      projectId,
      { status: 'verifying', activeRunId: runId },
      { status: 'healing' },
    );
    if (!moved) throw new AppError('状态冲突：项目状态已变化', 'STATE_CONFLICT');
    healingStarted = true;
    // 探测失败触发的自动自愈同样消费 token，计入 heal 动作（手动修复在 POST /heal 路由记录）
    await recordTokenAction(deps.store, { action: 'heal', owner: project.owner });
    await deps.store
      .addMessage({ projectId, role: 'user', kind: 'heal', content: `运行时错误：${truncate(errorsText, 300)}` })
      .catch(() => {});

    const currentFull = await deps.store.getVersion(candidate.id);
    if (!currentFull) throw new AppError('候选版本不存在', 'NOT_FOUND');

    send(emit, { type: 'stage', agent: 'healer', status: 'start', label: AGENT_LABELS.healer });
    const healRes = await callLLM({
      deps,
      projectId,
      runId,
      agent: 'healer',
      modelRole: 'coder',
      purpose: 'heal',
      messages: [
        { role: 'system', content: HEAL_SYSTEM },
        {
          role: 'user',
          // 布局类缺陷（错位 / 溢出 / 控件不可达）附带确定性修复指引，避免模型只改表面
          content: healUserMessage(
            currentFull.html,
            { message: `${errorsText}${issueFixHints(issues)}` },
            currentFull.files,
          ),
        },
      ],
      maxOutputTokens: llmMaxOutputTokens(),
      signal,
      onDelta: (text) => send(emit, { type: 'delta', agent: 'healer', text }),
      meta: { step: 'heal', trigger: 'probe' },
    });

    const validateStart = Date.now();
    const validation = await validateArtifactStatic(healRes.text);
    await recordToolRun({
      deps,
      projectId,
      runId,
      kind: 'validate',
      tool: 'html.validate',
      ok: validation.report.ok,
      durationMs: Date.now() - validateStart,
      agent: 'healer',
      errorCode: validation.report.ok ? null : 'VALIDATION_FAILED',
      meta: { stage: 'static', step: 'heal' },
    });
    send(emit, { type: 'verify', stage: 'static', ok: validation.report.ok, issues: validation.report.issues });
    send(emit, { type: 'stage', agent: 'healer', status: 'done', label: AGENT_LABELS.healer });

    const blockers = validation.report.issues.filter((i) => i.severity === 'blocker');
    if (!validation.report.ok || !validation.html) {
      throw new AppError(`自愈产物未通过校验：${issuesToMessage(blockers)}`, 'VALIDATION_FAILED');
    }

    const healVersion = await deps.store.addVersion({
      projectId,
      kind: 'heal',
      html: validation.html,
      files: validation.files,
      summary: `自动修复：${truncate(issues[0]?.message ?? errorsText, 26)}`,
      model: healRes.model,
      promptTokens: healRes.promptTokens,
      completionTokens: healRes.completionTokens,
      durationMs: healRes.durationMs,
      parentId: candidate.id,
    });
    const back = await deps.store.casUpdateProject(
      projectId,
      { status: 'healing', activeRunId: runId },
      { status: 'verifying' },
    );
    if (!back) throw new AppError('状态冲突：项目状态已变化', 'STATE_CONFLICT');

    send(emit, { type: 'heal', trigger: 'probe', attempt: 1, ok: true });
    send(emit, { type: 'probe_request', versionId: healVersion.id, windowMs: AGENT_POLICY.probeWindowMs });
    send(emit, { type: 'done', projectId, status: 'verifying', versionId: healVersion.id });
  } catch (err) {
    if (healingStarted) send(emit, { type: 'heal', trigger: 'probe', attempt: 1, ok: false });
    await finalizeFailure(deps, projectId, runId, err, emit);
  }
}

// ─── 手动修复（POST /heal）：用户在「自检未通过」后主动触发 Healer ─────────────────────

export interface ManualHealOpts {
  project: ProjectDTO;
  current: VersionDTO;
  error: { message: string; stack?: string };
  runId: string;
}

export async function runManualHeal(deps: Deps, opts: ManualHealOpts, emit: Emit, signal: AbortSignal): Promise<void> {
  const { project, current, error, runId } = opts;
  const projectId = project.id;
  let healingStarted = false;
  try {
    // 路由（POST /heal）已完成 ready → healing 的 CAS 迁移并写入 activeRunId；
    // 这里只做 fencing 校验（status + activeRunId 仍匹配本次 run），不重复迁移。
    const moved = await deps.store.casUpdateProject(
      projectId,
      { status: 'healing', activeRunId: runId },
      { status: 'healing' },
    );
    if (!moved) throw new AppError('状态冲突：项目状态已变化', 'STATE_CONFLICT');
    healingStarted = true;
    await deps.store
      .addMessage({ projectId, role: 'user', kind: 'heal', content: `运行时错误：${truncate(error.message, 300)}` })
      .catch(() => {});
    send(emit, { type: 'stage', agent: 'healer', status: 'start', label: AGENT_LABELS.healer });
    const healRes = await callLLM({
      deps,
      projectId,
      runId,
      agent: 'healer',
      modelRole: 'coder',
      purpose: 'heal',
      messages: [
        { role: 'system', content: HEAL_SYSTEM },
        { role: 'user', content: healUserMessage(current.html, error, current.files) },
      ],
      maxOutputTokens: llmMaxOutputTokens(),
      signal,
      onDelta: (text) => send(emit, { type: 'delta', agent: 'healer', text }),
      meta: { step: 'heal', trigger: 'manual' },
    });
    const validateStart = Date.now();
    const validation = await validateArtifactStatic(healRes.text);
    await recordToolRun({
      deps,
      projectId,
      runId,
      kind: 'validate',
      tool: 'html.validate',
      ok: validation.report.ok,
      durationMs: Date.now() - validateStart,
      agent: 'healer',
      errorCode: validation.report.ok ? null : 'VALIDATION_FAILED',
      meta: { stage: 'static', step: 'manual-heal' },
    });
    send(emit, { type: 'verify', stage: 'static', ok: validation.report.ok, issues: validation.report.issues });
    send(emit, { type: 'stage', agent: 'healer', status: 'done', label: AGENT_LABELS.healer });
    if (!validation.report.ok || !validation.html) {
      throw new AppError(`修复产物未通过校验：${issuesToMessage(validation.report.issues)}`, 'VALIDATION_FAILED');
    }
    const healed = await deps.store.addVersion({
      projectId,
      kind: 'heal',
      html: validation.html,
      files: validation.files,
      summary: `自动修复：${truncate(error.message, 26)}`,
      model: healRes.model,
      promptTokens: healRes.promptTokens,
      completionTokens: healRes.completionTokens,
      durationMs: healRes.durationMs,
      parentId: current.id,
    });
    const back = await deps.store.casUpdateProject(
      projectId,
      { status: 'healing', activeRunId: runId },
      { status: 'verifying' },
    );
    if (!back) throw new AppError('状态冲突：项目状态已变化', 'STATE_CONFLICT');
    send(emit, { type: 'heal', trigger: 'probe', attempt: 1, ok: true });
    send(emit, { type: 'probe_request', versionId: healed.id, windowMs: AGENT_POLICY.probeWindowMs });
    send(emit, { type: 'done', projectId, status: 'verifying', versionId: healed.id });
  } catch (err) {
    if (healingStarted) send(emit, { type: 'heal', trigger: 'probe', attempt: 1, ok: false });
    await finalizeFailure(deps, projectId, runId, err, emit);
  }
}
