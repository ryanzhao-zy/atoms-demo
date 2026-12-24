import os from 'node:os';
import { AppError } from '../errors.ts';
import { startSpan } from '../apm.ts';
import { refundRunCredits, settleRunCredits } from '../billing/index.ts';
import { getProvider } from '../llm/models.ts';
import { getStore } from '../store/index.ts';
import type { JobDTO, Plan, SSEEvent, VerifyIssue } from '../types.ts';
import type { Deps, Emit } from '../agents/orchestrator.ts';
import {
  finalizeFailure,
  runBuild,
  runEdit,
  runManualHeal,
  runPlanning,
  runProbeResult,
  runReplan,
} from '../agents/orchestrator.ts';
import { notifyRunEvent } from './event-bus.ts';

interface WorkerState {
  started: boolean;
  workerId: string;
  controllers: Map<string, AbortController>;
}

const g = globalThis as unknown as { __nucleusWorker?: WorkerState };

function state(): WorkerState {
  if (!g.__nucleusWorker) {
    g.__nucleusWorker = {
      started: false,
      workerId: `${os.hostname()}:${process.pid}:${crypto.randomUUID().slice(0, 8)}`,
      controllers: new Map(),
    };
  }
  return g.__nucleusWorker;
}

function numEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 进程内取消：abort 正在执行的同 project+run 的 worker 任务（跨进程由心跳 + cancel_requested 兜底） */
export function cancelRunInProcess(projectId: string, runId: string): number {
  let n = 0;
  const prefix = `${projectId}:${runId}:`;
  for (const [key, ctrl] of state().controllers) {
    if (key.startsWith(prefix)) {
      ctrl.abort(new Error('请求已取消'));
      n += 1;
    }
  }
  return n;
}

async function dispatchJob(deps: Deps, job: JobDTO, emit: Emit, signal: AbortSignal): Promise<void> {
  const { store } = deps;
  const p = job.payload;
  switch (job.kind) {
    case 'planning': {
      const project = await store.getProject(job.projectId);
      if (!project) throw new AppError('项目不存在', 'NOT_FOUND');
      const prompt = typeof p.prompt === 'string' ? p.prompt : project.initialPrompt;
      const mode = p.mode === 'fast' ? 'fast' : 'review';
      await runPlanning(
        deps,
        { project, prompt, mode, runId: job.runId, skipPromptMessage: p.skipPromptMessage === true },
        emit,
        signal,
      );
      return;
    }
    case 'replan': {
      const project = await store.getProject(job.projectId);
      if (!project) throw new AppError('项目不存在', 'NOT_FOUND');
      await runReplan(deps, { project, prompt: project.initialPrompt, runId: job.runId }, emit, signal);
      return;
    }
    case 'build': {
      const project = await store.getProject(job.projectId);
      if (!project) throw new AppError('项目不存在', 'NOT_FOUND');
      const plan = p.plan as Plan | undefined;
      if (!plan || typeof plan !== 'object') throw new AppError('构建任务缺少计划', 'INTERNAL');
      const planId = typeof p.planId === 'string' ? p.planId : '';
      const prompt = typeof p.prompt === 'string' ? p.prompt : project.initialPrompt;
      await runBuild(deps, { project, prompt, plan, planId, runId: job.runId }, emit, signal);
      return;
    }
    case 'edit': {
      const project = await store.getProject(job.projectId);
      if (!project) throw new AppError('项目不存在', 'NOT_FOUND');
      const versionId = typeof p.currentVersionId === 'string' ? p.currentVersionId : project.currentVersionId;
      const current = versionId ? await store.getVersion(versionId) : null;
      if (!current) throw new AppError('当前版本不存在', 'NOT_FOUND');
      const instruction = typeof p.instruction === 'string' ? p.instruction : '';
      await runEdit(deps, { project, current, instruction, runId: job.runId }, emit, signal);
      return;
    }
    case 'probe': {
      const project = await store.getProject(job.projectId);
      if (!project) throw new AppError('项目不存在', 'NOT_FOUND');
      const versionId = typeof p.candidateVersionId === 'string' ? p.candidateVersionId : '';
      const candidate = versionId ? await store.getVersionMeta(versionId) : null;
      if (!candidate) throw new AppError('候选版本不存在', 'NOT_FOUND');
      const ok = p.ok === true;
      const issues = Array.isArray(p.issues) ? (p.issues as VerifyIssue[]) : [];
      await runProbeResult(deps, { project, candidate, ok, issues, runId: job.runId }, emit, signal);
      return;
    }
    case 'heal': {
      const project = await store.getProject(job.projectId);
      if (!project) throw new AppError('项目不存在', 'NOT_FOUND');
      const versionId = typeof p.currentVersionId === 'string' ? p.currentVersionId : project.currentVersionId;
      const current = versionId ? await store.getVersion(versionId) : null;
      if (!current) throw new AppError('当前版本不存在', 'NOT_FOUND');
      const err = p.error && typeof p.error === 'object' ? (p.error as { message?: unknown; stack?: unknown }) : {};
      const message = typeof err.message === 'string' ? err.message : '未知错误';
      const stack = typeof err.stack === 'string' ? err.stack : undefined;
      await runManualHeal(deps, { project, current, error: { message, stack }, runId: job.runId }, emit, signal);
      return;
    }
    default:
      throw new AppError(`未知任务类型: ${String(job.kind)}`, 'INTERNAL');
  }
}

export interface ExecuteJobOptions {
  workerId: string;
  leaseMs: number;
  heartbeatMs: number;
}

/**
 * 执行已领取的任务：orchestrator emit → 持久化 run_events（顺序串行）+ 进程内唤醒；
 * 心跳续租 / 感知取消（cancelRequested / 租约丢失 → abort）；结束时 completeJob。
 */
export async function executeJob(deps: Deps, job: JobDTO, opts: ExecuteJobOptions): Promise<JobDTO | null> {
  const { store } = deps;
  const projectId = job.projectId;
  const runId = job.runId;
  const ctrl = new AbortController();
  const key = `${projectId}:${runId}:${job.id}`;
  state().controllers.set(key, ctrl);
  const span = startSpan('job.execute', {
    project_id: projectId,
    run_id: runId,
    job_id: job.id,
    job_kind: job.kind,
    attempt: job.attempts,
    worker_id: opts.workerId,
  });

  let chain: Promise<void> = Promise.resolve();
  let doneEmitted = false;
  let doneStatus: string | null = null;
  let lastError: string | null = null;
  let cancelled = job.cancelRequested;

  const emit: Emit = (event: SSEEvent) => {
    if (event.type === 'done') {
      doneEmitted = true;
      doneStatus = event.status;
    }
    if (event.type === 'error') lastError = `${event.code}: ${event.message}`;
    const payload = JSON.stringify(event);
    chain = chain
      .then(async () => {
        await store.appendRunEvent({ projectId, runId, type: event.type, payload });
        notifyRunEvent(projectId);
      })
      .catch((err) => {
        console.error('[worker] append event failed:', err instanceof Error ? err.message : err);
      });
  };

  const timer = setInterval(() => {
    void (async () => {
      try {
        const hb = await store.heartbeatJob(job.id, opts.workerId, opts.leaseMs);
        if (!hb.ok || hb.cancelRequested) ctrl.abort(new Error('请求已取消'));
      } catch {
        /* 心跳失败交给租约超时回收 */
      }
    })();
  }, opts.heartbeatMs);
  timer.unref?.();

  try {
    if (cancelled) {
      await finalizeFailure(deps, projectId, runId, new AppError('请求已取消', 'CANCELLED'), emit);
    } else {
      await dispatchJob(deps, job, emit, ctrl.signal);
    }
  } catch (err) {
    const aborted =
      ctrl.signal.aborted || (err instanceof Error && (err.name === 'AbortError' || err.message === '请求已取消'));
    if (aborted) cancelled = true;
    if (!doneEmitted) {
      await finalizeFailure(
        deps,
        projectId,
        runId,
        aborted ? new AppError('请求已取消', 'CANCELLED') : err,
        emit,
      ).catch(() => {});
    }
    lastError = err instanceof Error ? err.message : String(err);
  } finally {
    clearInterval(timer);
    state().controllers.delete(key);
    await chain;
  }

  if (ctrl.signal.aborted) cancelled = true;
  const status: 'succeeded' | 'failed' | 'cancelled' = cancelled ? 'cancelled' : lastError ? 'failed' : 'succeeded';

  // 积分结算（按 runId 幂等；done(verifying) 时保留 hold，等待后续 probe 收口）
  try {
    const project = await store.getProject(projectId);
    const owner = project?.owner;
    if (owner && owner !== 'seed') {
      const aborted = cancelled || ctrl.signal.aborted;
      if (aborted || lastError || !doneEmitted || doneStatus === 'error') {
        await refundRunCredits(
          store,
          owner,
          runId,
          aborted ? 'cancelled' : doneStatus === 'error' ? 'run_error' : 'job_failed',
        );
      } else if (doneStatus === 'ready' || doneStatus === 'awaiting_approval') {
        await settleRunCredits(store, owner, projectId, runId);
      }
    }
  } catch (err) {
    console.error('[worker] billing settle failed:', err instanceof Error ? err.message : err);
  }

  span.end({ job_status: status, last_error: lastError ?? undefined });
  await store.completeJob(job.id, opts.workerId, status, lastError).catch(() => false);
  return store.getJob(job.id);
}

export interface WorkerLoopOptions {
  workerId?: string;
  pollMs?: number;
  leaseMs?: number;
  heartbeatMs?: number;
}

export function startWorkerLoop(deps: Deps, opts: WorkerLoopOptions = {}) {
  const workerId = opts.workerId ?? state().workerId;
  const pollMs = Math.max(20, opts.pollMs ?? numEnv('WORKER_POLL_MS', 100));
  const leaseMs = Math.max(1000, opts.leaseMs ?? numEnv('WORKER_LEASE_MS', 5 * 60_000));
  const heartbeatMs = Math.max(200, opts.heartbeatMs ?? numEnv('WORKER_HEARTBEAT_MS', 5000));
  let stopped = false;
  const loop = (async () => {
    while (!stopped) {
      let job: JobDTO | null = null;
      try {
        job = await deps.store.claimJob({ workerId, leaseMs });
      } catch (err) {
        console.error('[worker] claim failed:', err instanceof Error ? err.message : err);
        await sleep(pollMs);
        continue;
      }
      if (!job) {
        await sleep(pollMs);
        continue;
      }
      await executeJob(deps, job, { workerId, leaseMs, heartbeatMs });
    }
  })();
  return {
    workerId,
    stop: async () => {
      stopped = true;
      await Promise.race([loop.catch(() => {}), sleep(50)]);
    },
  };
}

/** 在 Web 进程内惰性启动内联 worker（默认开启；独立 worker 部署时设 INLINE_WORKER_DISABLED=1） */
export function ensureWorkerStarted(): void {
  const s = state();
  if (s.started) return;
  if (process.env.INLINE_WORKER_DISABLED === '1') return;
  s.started = true;
  const deps: Deps = { store: getStore(), provider: getProvider().provider };
  startWorkerLoop(deps, { workerId: s.workerId });
}

/** 供单测 / 独立 worker 脚本使用：领取并处理一个任务 */
export async function processNextJob(
  deps: Deps,
  opts: { workerId?: string; leaseMs?: number; heartbeatMs?: number; now?: number } = {},
): Promise<JobDTO | null> {
  const workerId = opts.workerId ?? 'worker-standalone';
  const leaseMs = opts.leaseMs ?? 60_000;
  const job = await deps.store.claimJob({ workerId, leaseMs, now: opts.now });
  if (!job) return null;
  return executeJob(deps, job, { workerId, leaseMs, heartbeatMs: opts.heartbeatMs ?? 5000 });
}
