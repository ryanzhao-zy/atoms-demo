'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  CircleAlert,
  Code2,
  Copy,
  ExternalLink,
  History,
  Layers,
  Link2,
  LoaderCircle,
  MessageSquareText,
  Monitor,
  RotateCw,
  Share2,
  ShieldCheck,
  Smartphone,
  Trash2,
  Waypoints,
  X,
} from 'lucide-react';
import type {
  AgentId,
  Plan,
  ProjectDetailDTO,
  ProjectStatus,
  ProjectTraceSummary,
  VerifyIssue,
  VersionMetaDTO,
} from '@/lib/types';
import { TRACE_KIND_LABELS, traceActionLabel } from '@/lib/traces';
import { AGENT_LABELS } from '@/lib/types';
import { decideRetry } from '@/lib/agents/retry';
import { versionRawUrl } from '@/lib/client/preview';
import { streamProjectEvents } from '@/lib/client/sse';
import { navigateWithTransition } from '@/lib/client/viewTransition';
import { PERF_CONSOLE_AVAILABLE } from '@/lib/perf/available';
import { cn, copyToClipboard } from '@/lib/client-utils';
import { LogoMark, ModeBadge } from '@/components/Brand';
import { agentMeta } from '@/lib/view/agents';
import {
  createWorkspaceState,
  deriveHealPhase,
  deriveProbeHud,
  healDiffTarget,
  selectAwaitingApproval,
  selectLatestPlan,
  stageInputFromState,
  workspaceReducer,
} from '@/lib/view/workspace';
import { deriveStageSteps } from '@/lib/view/stageRail';
import { resolveComparePair } from '@/lib/view/compare';
import { deriveSuggestions, type Suggestion } from '@/lib/view/suggestions';
import { AgentBadge } from '@/components/agent/AgentBadge';
import { sparkBurst } from '@/components/motion/sparkBurst';
import { AgentMessage, ChatStreamingCard, EmptyConversationNote } from '@/components/studio/AgentMessage';
import { BuildSketch } from '@/components/studio/BuildSketch';
import { CodeModal } from '@/components/studio/CodeModal';
import { Composer } from '@/components/studio/Composer';
import { HealCard } from '@/components/studio/HealCard';
import { PlanCard } from '@/components/studio/PlanCard';
import { PreviewFrame } from '@/components/studio/PreviewFrame';
import { ProbeHud } from '@/components/studio/ProbeHud';
import { StageRail } from '@/components/studio/StageRail';
import { VersionFilmstrip } from '@/components/studio/VersionFilmstrip';
import { VersionCompareModal } from '@/components/studio/VersionCompareModal';
import { toast } from '@/components/studio/toast';
import { useElapsed } from '@/components/studio/hooks/useElapsed';
import { usePlanEditor } from '@/components/studio/hooks/usePlanEditor';
import { PROBE_WINDOW_MS, useWorkspaceRuns } from '@/components/studio/hooks/useWorkspaceRuns';

const STATUS_META: Record<ProjectStatus, { label: string; cls: string; spin?: boolean }> = {
  planning: { label: '规划中', cls: 'border-warn/25 bg-warn/10 text-warn', spin: true },
  awaiting_approval: { label: '待确认计划', cls: 'border-accent/30 bg-accent/10 text-accent' },
  building: { label: '构建中', cls: 'border-warn/25 bg-warn/10 text-warn', spin: true },
  verifying: { label: '运行时自检中', cls: 'border-warn/25 bg-warn/10 text-warn', spin: true },
  healing: { label: '自动修复中', cls: 'border-warn/25 bg-warn/10 text-warn', spin: true },
  ready: { label: '已保存', cls: 'border-ok/20 bg-ok/10 text-ok' },
  error: { label: '失败', cls: 'border-err/25 bg-err/10 text-err' },
  racing: { label: '竞速中', cls: 'border-warn/25 bg-warn/10 text-warn', spin: true },
};

const ICON_BTN =
  'inline-flex size-8 items-center justify-center rounded-lg text-muted transition hover:bg-panel-2 hover:text-ink disabled:pointer-events-none disabled:opacity-35';

function IconButton({
  title,
  onClick,
  disabled,
  children,
}: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick} disabled={disabled} className={ICON_BTN}>
      {children}
    </button>
  );
}

function ThinkingCard({ agent, label, elapsedMs }: { agent: AgentId; label: string; elapsedMs: number }) {
  return (
    <div className="motion-msg-in rounded-2xl border border-accent/25 bg-panel p-3.5 shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2">
        <AgentBadge agent={agent} state="thinking" size={22} sub={label} />
        <span className="ml-auto shrink-0 font-mono text-[11px] text-dim">{(elapsedMs / 1000).toFixed(1)}s</span>
      </div>
      <div className="motion-shimmer-text mt-2 text-xs">{agentMeta(agent).thinking}</div>
    </div>
  );
}

export default function WorkspaceClient({
  initial,
  llmMode,
}: {
  initial: ProjectDetailDTO;
  llmMode: { mode: 'mock' | 'live'; model: string };
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(workspaceReducer, initial, createWorkspaceState);
  const { project, messages, versions, previewVersionId, run, runError, flow, reveal } = state;
  const projectId = project.id;

  const [mounted, setMounted] = useState(false);
  const [pageOrigin, setPageOrigin] = useState('');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [refreshKey, setRefreshKey] = useState(0);
  const [codeOpen, setCodeOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [input, setInput] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [compare, setCompare] = useState<{
    fromId: string;
    toId: string;
    title: string;
    issues?: VerifyIssue[];
  } | null>(null);
  const [suggestionsDismissed, setSuggestionsDismissed] = useState(false);
  const [versionDrawerOpen, setVersionDrawerOpen] = useState(false);
  const [traces, setTraces] = useState<ProjectTraceSummary[]>(() => initial.traces ?? []);
  const [traceOpen, setTraceOpen] = useState(false);
  const [mobileView, setMobileView] = useState<'chat' | 'preview'>(() =>
    ['planning', 'awaiting_approval', 'building', 'verifying', 'healing'].includes(project.status) ? 'chat' : 'preview',
  );

  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const publishBtnRef = useRef<HTMLButtonElement | null>(null);
  const publishBusyRef = useRef(false);

  const running = run !== null;
  const elapsed = useElapsed(running);
  const latestPlan = selectLatestPlan(state);
  const editablePlan = selectAwaitingApproval(state);
  const planEditor = usePlanEditor(latestPlan);

  const refreshDetail = useCallback(async () => {
    const res = await fetch(`/api/projects/${projectId}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as ProjectDetailDTO;
    dispatch({ type: 'detail/loaded', detail: data });
    setTraces(data.traces ?? []);
  }, [projectId]);

  const { startRun, triggerProbe, stop, probingRef } = useWorkspaceRuns({ projectId, dispatch, refreshDetail });

  useEffect(() => {
    setPageOrigin(window.location.origin);
    setMounted(true);
    try {
      const saved = localStorage.getItem('nucleus:device');
      if (saved === 'mobile' || saved === 'desktop') setDevice(saved);
    } catch {
      /* localStorage 不可用 */
    }
  }, []);

  useEffect(() => {
    if (!mounted) return;
    try {
      localStorage.setItem('nucleus:device', device);
    } catch {
      /* 存储不可用 */
    }
  }, [device, mounted]);

  // 非终态且本客户端没有活跃流（刷新 / 其他标签页 / 断线）：订阅持久化事件流（SSE 断线续传 + Last-Event-ID），
  // 详情轮询仅作兜底（verifying 由探测循环接管）
  useEffect(() => {
    if (running) return;
    if (!['planning', 'building', 'healing'].includes(project.status)) return;
    const ctrl = new AbortController();
    let lastEventId: string | null = null;
    let stopped = false;
    const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
    void (async () => {
      await refreshDetail().catch(() => {});
      while (!stopped && !ctrl.signal.aborted) {
        let sawDone = false;
        try {
          const res = await streamProjectEvents(projectId, {
            signal: ctrl.signal,
            runId: project.activeRunId,
            lastEventId,
            onEvent: (ev) => {
              if (ev.type === 'done') sawDone = true;
              dispatch({ type: 'sse', event: ev });
            },
          });
          if (res.lastEventId) lastEventId = res.lastEventId;
        } catch {
          if (ctrl.signal.aborted) break;
        }
        await refreshDetail().catch(() => {});
        if (stopped || ctrl.signal.aborted || sawDone) break;
        await sleep(800);
      }
    })();
    const id = window.setInterval(() => {
      void refreshDetail().catch(() => {});
    }, 5000);
    return () => {
      stopped = true;
      ctrl.abort();
      window.clearInterval(id);
    };
  }, [project.status, project.activeRunId, running, refreshDetail, projectId, dispatch]);

  useEffect(() => {
    if (!previewVersionId && project.currentVersionId) {
      dispatch({ type: 'preview/select', versionId: project.currentVersionId });
    }
  }, [previewVersionId, project.currentVersionId]);

  const streamingChatLen = run?.kind === 'chat' ? run.text.length : 0;
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, running, project.status, latestPlan?.id, streamingChatLen]);

  // 移动端默认视图随运行状态切换：运行中 → 协作；就绪 → 预览
  const prevStatusRef = useRef(project.status);
  useEffect(() => {
    const prev = prevStatusRef.current;
    if (prev !== project.status) {
      if (['planning', 'awaiting_approval', 'building', 'verifying', 'healing'].includes(project.status)) {
        setMobileView('chat');
      } else if (project.status === 'ready' && ['building', 'verifying', 'healing'].includes(prev)) {
        setMobileView('preview');
      }
    }
    prevStatusRef.current = project.status;
  }, [project.status]);

  useEffect(() => {
    setSuggestionsDismissed(false);
  }, [versions.length]);

  useEffect(() => {
    if (!running) setCancelling(false);
  }, [running]);

  useEffect(() => {
    if (!versionDrawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setVersionDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [versionDrawerOpen]);

  // 页面加载 / 刷新后若处于 verifying：自动对候选版本发起探测（探测循环内部有版本守卫）
  useEffect(() => {
    if (!mounted) return;
    if (project.status !== 'verifying' || !project.activeRunId) return;
    const cand = versions[versions.length - 1];
    if (!cand) return;
    if (probingRef.current === cand.id) return;
    void triggerProbe(cand.id);
  }, [mounted, project.status, project.activeRunId, versions, triggerProbe, probingRef]);

  // 步骤推导 + 预览舞台顶部胶囊显隐（刷新恢复的历史完成态不闪胶囊）
  const railInput = useMemo(() => stageInputFromState(state), [state]);
  const steps = useMemo(() => deriveStageSteps(railInput), [railInput]);
  const activeStatus = ['planning', 'awaiting_approval', 'building', 'verifying', 'healing'].includes(project.status);
  const [railVisible, setRailVisible] = useState(activeStatus);
  const wasActiveRef = useRef(activeStatus);
  useEffect(() => {
    if (activeStatus) {
      setRailVisible(true);
    } else if (wasActiveRef.current && (project.status === 'ready' || project.status === 'error')) {
      setRailVisible(true);
    }
    wasActiveRef.current = activeStatus;
  }, [activeStatus, project.status]);
  const dismissRail = useCallback(() => setRailVisible(false), []);

  const probeHud = useMemo(() => deriveProbeHud(state), [state]);
  const healPhase = useMemo(() => deriveHealPhase(state), [state]);

  // 运行链路列表：历史 runs 聚合 + 当前进行中的 activeRunId（若尚未写入 runs）
  const traceRows = useMemo(() => {
    const rows = [...traces];
    if (project.activeRunId && !rows.some((t) => t.runId === project.activeRunId)) {
      rows.unshift({
        runId: project.activeRunId,
        startedAt: project.updatedAt,
        endedAt: project.updatedAt,
        calls: 0,
        kinds: [],
      });
    }
    return rows;
  }, [traces, project.activeRunId, project.updatedAt]);

  useEffect(() => {
    if (!traceOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setTraceOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [traceOpen]);

  const versionsById = useMemo(() => {
    const map: Record<string, VersionMetaDTO> = {};
    for (const v of versions) map[v.id] = v;
    return map;
  }, [versions]);
  const previewVersion = previewVersionId ? versionsById[previewVersionId] : undefined;
  const isPreviewingCurrent = Boolean(previewVersionId && previewVersionId === project.currentVersionId);
  const shareUrl = pageOrigin ? `${pageOrigin}/p/${project.slug}` : '';
  const iframeUrl =
    mounted && previewVersionId
      ? versionRawUrl(previewVersionId, {
          bridge: false,
          cacheBust: refreshKey,
          perf: PERF_CONSOLE_AVAILABLE,
        })
      : null;
  const statusMeta = STATUS_META[project.status] ?? STATUS_META.ready;
  const pinnedVersion = project.publishedVersionId ? versionsById[project.publishedVersionId] : undefined;
  const hasVersions = versions.length > 0;

  const comparePair = useMemo(() => resolveComparePair(versions, previewVersionId), [versions, previewVersionId]);
  const healDiff = useMemo(() => healDiffTarget(state), [state]);
  const suggestions = useMemo(
    () =>
      deriveSuggestions({
        ready: project.status === 'ready' && !running && !editablePlan,
        canCompare: Boolean(comparePair),
        dismissed: suggestionsDismissed,
      }),
    [project.status, running, editablePlan, comparePair, suggestionsDismissed],
  );
  const previewThumbUrl = mounted && previewVersionId ? versionRawUrl(previewVersionId, { bridge: false }) : null;

  const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;
  const lastResultFailed = Boolean(
    lastMessage &&
    lastMessage.role === 'assistant' &&
    lastMessage.kind === 'result' &&
    (lastMessage.content.startsWith('失败（') || lastMessage.content.startsWith('自检未通过')),
  );
  const lastEditMessage = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m && m.role === 'user' && m.kind === 'edit') return m;
    }
    return null;
  }, [messages]);
  const canRetryLastEdit = lastResultFailed && project.status === 'ready' && !running && Boolean(lastEditMessage);
  // error 收口（如构建校验重试耗尽）后的显式重试：与 /retry 服务端共用同一决策函数，保证按钮语义一致
  const retryDecision = useMemo(() => decideRetry(latestPlan), [latestPlan]);
  const compareFrom = compare ? versionsById[compare.fromId] : undefined;
  const compareTo = compare ? versionsById[compare.toId] : undefined;

  async function handlePlanAction(action: 'approve' | 'edit' | 'replan') {
    if (!latestPlan) return;
    let planPayload: Plan | undefined;
    if (action === 'edit') {
      planPayload = planEditor.normalize();
      dispatch({ type: 'plan/apply-draft', planId: latestPlan.id, plan: planPayload });
    }
    await startRun({
      url: `/api/projects/${projectId}/plan`,
      body: { action, plan: planPayload },
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      kind: action === 'replan' ? 'plan' : 'build',
      label: action === 'replan' ? AGENT_LABELS.emma : AGENT_LABELS.alex,
      agent: action === 'replan' ? 'emma' : 'alex',
      flow: 'create',
    });
  }

  async function runEdit(text: string): Promise<string | null> {
    dispatch({
      type: 'message/local',
      message: {
        id: `local-${crypto.randomUUID()}`,
        projectId,
        role: 'user',
        kind: 'chat',
        content: text,
        versionId: null,
        createdAt: Date.now(),
      },
    });
    return startRun({
      url: `/api/projects/${projectId}/messages`,
      body: { content: text },
      kind: 'chat',
      label: '项目助理',
      agent: 'mike',
      flow: 'edit',
    });
  }

  async function sendEdit() {
    const text = input.trim();
    if (text.length < 2 || running) return;
    setInput('');
    const err = await runEdit(text);
    if (err) setInput(text);
  }

  async function retryLastEdit() {
    if (!lastEditMessage || retrying || running) return;
    setRetrying(true);
    toast.info('正在重试上一次修改…');
    const err = await runEdit(lastEditMessage.content);
    setRetrying(false);
    if (err) setInput(lastEditMessage.content);
  }

  /** error 项目显式重试：服务端按 decideRetry 收口（有已批准计划 → 重新构建；否则重新规划） */
  async function retryFailedBuild(action?: 'replan') {
    if (retrying || running || project.status !== 'error') return;
    setRetrying(true);
    const kind = action === 'replan' ? 'replan' : retryDecision.kind;
    toast.info(kind === 'build' ? '正在按已批准的计划重新构建…' : '正在重新规划…');
    await startRun({
      url: `/api/projects/${projectId}/retry`,
      body: action === 'replan' ? { action: 'replan' } : {},
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      kind: kind === 'build' ? 'build' : 'plan',
      label: kind === 'build' ? AGENT_LABELS.alex : AGENT_LABELS.emma,
      agent: kind === 'build' ? 'alex' : 'emma',
      flow: 'create',
    });
    setRetrying(false);
  }

  function cancelRun() {
    if (cancelling) return;
    setCancelling(true);
    toast.info('正在取消本次生成…');
    stop();
  }

  function handleSuggestion(suggestion: Suggestion) {
    if (suggestion.kind === 'fill') {
      setInput(suggestion.label);
      composerRef.current?.focus();
      return;
    }
    if (suggestion.kind === 'publish') {
      setShareOpen(true);
      return;
    }
    if (suggestion.kind === 'compare' && comparePair) {
      setCompare({ fromId: comparePair.from.id, toId: comparePair.to.id, title: '版本对比' });
    }
  }

  async function handleRollback(versionId: string) {
    if (running) return;
    try {
      const res = await fetch(`/api/projects/${projectId}/rollback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        dispatch({ type: 'run/error', message: data?.error?.message ?? '恢复版本失败' });
        return;
      }
      await refreshDetail().catch(() => {});
      dispatch({ type: 'preview/select', versionId });
      toast.success('已恢复为当前版本');
    } catch {
      dispatch({ type: 'run/error', message: '恢复版本失败，请检查网络' });
    }
  }

  async function setPublishMode(mode: 'latest' | 'pinned') {
    if (publishBusyRef.current) return;
    publishBusyRef.current = true;
    try {
      const targetVersion = mode === 'pinned' ? (previewVersionId ?? project.currentVersionId) : undefined;
      const res = await fetch(`/api/projects/${projectId}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'pinned' ? { mode, versionId: targetVersion } : { mode }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        dispatch({ type: 'run/error', message: data?.error?.message ?? '切换发布模式失败' });
        return;
      }
      await refreshDetail().catch(() => {});
      toast.success('发布链接已就绪，分享给任何人吧~');
      const rect = publishBtnRef.current?.getBoundingClientRect();
      if (rect) sparkBurst(rect.left + rect.width / 2, rect.top + rect.height / 2);
    } catch {
      dispatch({ type: 'run/error', message: '切换发布模式失败，请检查网络' });
    } finally {
      publishBusyRef.current = false;
    }
  }

  async function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    try {
      const res = await fetch(`/api/projects/${projectId}`, { method: 'DELETE' });
      if (res.ok) navigateWithTransition(router, '/');
      else dispatch({ type: 'run/error', message: '删除失败，请重试' });
    } catch {
      dispatch({ type: 'run/error', message: '删除失败，请检查网络' });
    }
  }

  async function copyShare() {
    if (!shareUrl) return;
    const ok = await copyToClipboard(shareUrl);
    if (ok) {
      setCopied(true);
      toast.success('链接已复制');
      window.setTimeout(() => setCopied(false), 1600);
    }
  }

  async function copyTraceId(runId: string) {
    const ok = await copyToClipboard(runId);
    if (ok) toast.success('traceId 已复制');
    else toast.error('复制失败，请手动复制');
  }

  const runningStep = steps.find((step) => step.status === 'running');
  const liveAnnouncement = runningStep
    ? `${runningStep.label}${runningStep.activity ? `：${runningStep.activity}` : ''}`
    : project.status === 'ready'
      ? '应用已就绪'
      : project.status === 'error'
        ? '任务失败'
        : '';

  return (
    <div className="motion-page-enter flex h-[100dvh] flex-col overflow-hidden bg-bg">
      <span className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </span>

      {/* Top bar */}
      <header className="flex h-12 flex-none items-center gap-2.5 border-b border-line bg-panel/70 px-3">
        <Link
          href="/"
          className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs text-muted transition hover:bg-panel-2 hover:text-ink"
        >
          <ChevronLeft className="size-4" />
          首页
        </Link>
        <span className="h-4 w-px bg-line-2" />
        <LogoMark className="size-6 rounded-lg" />
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">{project.title}</h1>
        <span className="hidden items-center gap-1.5 rounded-full border border-line bg-panel-2 px-2.5 py-1 text-[11px] text-muted sm:inline-flex">
          <Layers className="size-3" />
          {versions.length} 个版本
        </span>
        {previewVersion?.verification ? (
          <span
            data-testid="sandbox-badge"
            title={`后端沙箱：${previewVersion.verification.engine}${previewVersion.verification.degraded ? `（${previewVersion.verification.degraded}）` : ''}`}
            className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] sm:inline-flex ${
              previewVersion.verification.authoritative
                ? previewVersion.verification.ok
                  ? 'border-ok/40 bg-ok/10 text-ok'
                  : 'border-err/40 bg-err/10 text-err'
                : 'border-line bg-panel-2 text-dim'
            }`}
          >
            <ShieldCheck className="size-3" />
            {previewVersion.verification.authoritative
              ? previewVersion.verification.ok
                ? '后端已验'
                : '后端验收未过'
              : '未后端验收'}
          </span>
        ) : null}
        <button
          type="button"
          onClick={() => setTraceOpen(true)}
          aria-label="运行链路 traceId"
          title="运行链路 traceId"
          data-testid="open-trace-dialog"
          className="grid size-7 shrink-0 place-items-center rounded-lg border border-line bg-panel-2 text-muted transition hover:border-accent/40 hover:text-ink"
        >
          <Waypoints className="size-3.5" />
        </button>
        <span
          className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px]', statusMeta.cls)}
        >
          {statusMeta.spin ? (
            <LoaderCircle className="size-3 animate-spin" />
          ) : project.status === 'error' ? (
            <CircleAlert className="size-3" />
          ) : (
            <Check className="size-3" />
          )}
          {statusMeta.label}
        </span>
        <Link
          href="/billing"
          className="hidden items-center gap-1 text-[11px] text-dim transition hover:text-muted sm:inline-flex"
        >
          积分 / 充值
        </Link>
        <span className="hidden md:inline-flex">
          <ModeBadge llm={llmMode} />
        </span>
      </header>

      {/* 移动端视图切换：协作 / 预览（桌面端两栏同时可见） */}
      <div
        className="flex h-10 flex-none items-center gap-1 border-b border-line bg-panel/60 px-2 lg:hidden"
        role="tablist"
        aria-label="工作台视图"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === 'chat'}
          onClick={() => setMobileView('chat')}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-lg px-3 text-xs transition',
            mobileView === 'chat' ? 'bg-panel-3 text-ink' : 'text-muted hover:text-ink',
          )}
        >
          <MessageSquareText className="size-3.5" />
          协作
          {running && <span className="size-1.5 animate-pulse-soft rounded-full bg-accent-2" />}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === 'preview'}
          onClick={() => setMobileView('preview')}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-lg px-3 text-xs transition',
            mobileView === 'preview' ? 'bg-panel-3 text-ink' : 'text-muted hover:text-ink',
          )}
        >
          <Monitor className="size-3.5" />
          预览
          <span className="font-mono text-[10px] text-dim">{previewVersion ? `v${previewVersion.number}` : '—'}</span>
        </button>
        <span className="ml-auto truncate pr-1 font-mono text-[10px] text-dim">
          {STATUS_META[project.status]?.label ?? ''}
        </span>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] lg:grid-cols-[248px_380px_minmax(0,1fr)] lg:grid-rows-1">
        {/* Sidebar: version timeline */}
        <aside className="hidden min-h-0 flex-col border-r border-line bg-panel/35 lg:flex">
          <div className="border-b border-line px-4 py-4">
            <div className="text-[10px] font-medium tracking-[0.14em] text-dim uppercase">当前项目</div>
            <div className="mt-1.5 truncate text-sm font-semibold">{project.title}</div>
            <div className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">{project.initialPrompt}</div>
          </div>
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2.5 py-3">
            <div className="flex items-center justify-between px-1.5 pb-2 text-[10px] font-medium tracking-[0.14em] text-dim uppercase">
              <span>版本时间线</span>
              <span>{versions.length}</span>
            </div>
            <VersionFilmstrip
              versions={versions}
              currentVersionId={project.currentVersionId}
              previewVersionId={previewVersionId}
              onPreview={(id) => dispatch({ type: 'preview/select', versionId: id })}
            />
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2.5 text-[11px]">
            {confirmDelete ? (
              <>
                <span className="text-err">确认删除？</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-md border border-line-2 px-2 py-1 text-muted hover:text-ink"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    className="rounded-md bg-err/20 px-2 py-1 font-medium text-err hover:bg-err/30"
                  >
                    删除
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="text-dim">{project.isSeed ? '灵感示例 · 只读展示' : 'Nucleus v1.0'}</span>
                {!project.isSeed && (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1 text-dim transition hover:text-err"
                  >
                    <Trash2 className="size-3.5" />
                    删除项目
                  </button>
                )}
              </>
            )}
          </div>
        </aside>

        {/* Chat column */}
        <section
          className={cn(
            'flex min-h-0 flex-col border-line bg-bg lg:border-r',
            mobileView !== 'chat' && 'hidden lg:flex',
          )}
        >
          <div className="flex h-12 flex-none items-center gap-2 border-b border-line bg-panel/60 px-3">
            <AgentBadge agent="mike" state={run?.kind === 'chat' ? 'thinking' : 'idle'} size={20} sub="项目助理" />
            <span className="ml-auto hidden truncate text-[10.5px] text-dim sm:inline">问问题，或直接说修改要求</span>
          </div>
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3.5 py-4">
            <div className="flex flex-col gap-3">
              {messages.length === 0 && !run && !(latestPlan && editablePlan) && (
                <EmptyConversationNote error={project.status === 'error'} />
              )}
              {messages.map((message, index) => {
                const isLast = index === messages.length - 1;
                return (
                  <AgentMessage
                    key={message.id}
                    m={message}
                    version={message.versionId ? versionsById[message.versionId] : undefined}
                    currentVersionId={project.currentVersionId}
                    onPreview={(id) => dispatch({ type: 'preview/select', versionId: id })}
                    onReEdit={
                      !running
                        ? (text) => {
                            setInput(text);
                            composerRef.current?.focus();
                          }
                        : undefined
                    }
                    onRetry={isLast && canRetryLastEdit ? () => void retryLastEdit() : undefined}
                    retrying={retrying}
                  />
                );
              })}

              {latestPlan && (
                <PlanCard
                  plan={latestPlan}
                  editable={editablePlan}
                  draft={planEditor.draft}
                  dirty={planEditor.dirty}
                  disabled={running || !editablePlan}
                  busyLabel={
                    !editablePlan && latestPlan.status === 'draft'
                      ? run?.kind === 'plan'
                        ? '重新规划中…'
                        : '已批准，开始施工'
                      : undefined
                  }
                  onDraftChange={planEditor.update}
                  onApprove={() => void handlePlanAction(planEditor.dirty ? 'edit' : 'approve')}
                  onReplan={() => void handlePlanAction('replan')}
                />
              )}

              {run && run.kind === 'plan' && (
                <ThinkingCard agent={run.agent ?? 'emma'} label={run.label} elapsedMs={elapsed} />
              )}
              {run && run.kind === 'chat' && <ChatStreamingCard text={run.text} />}
              {run && (run.kind === 'build' || run.kind === 'edit') && (
                <BuildSketch agent={run.agent ?? 'alex'} kind={run.kind} text={run.text} elapsedMs={elapsed} />
              )}
              {healPhase && (
                <HealCard
                  phase={healPhase}
                  issues={flow.probeIssues}
                  elapsedMs={elapsed}
                  onOpenDiff={
                    healDiff
                      ? () =>
                          setCompare({
                            fromId: healDiff.fromId,
                            toId: healDiff.toId,
                            title: 'Healer 修复明细',
                            issues: flow.probeIssues,
                          })
                      : undefined
                  }
                />
              )}
              {run?.kind === 'heal' && !healPhase && (
                <BuildSketch agent="healer" kind="heal" text={run.text} elapsedMs={elapsed} />
              )}

              {project.status === 'error' && !running && (
                <div
                  data-testid="retry-card"
                  className="motion-msg-in rounded-2xl border border-err/25 bg-panel p-3.5 shadow-[var(--shadow-card)]"
                >
                  <div className="flex items-start gap-2">
                    <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-err" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium leading-snug text-ink">
                        {retryDecision.kind === 'build' ? '构建失败，未产出可用版本' : '这次规划没有成功'}
                      </div>
                      <div className="mt-0.5 text-[11px] leading-relaxed text-muted">
                        {retryDecision.kind === 'build'
                          ? '积分与配额已退回。可以按已批准的计划重新构建一次，也可以让 Emma 换个方案。'
                          : '积分与配额已退回。可以重新规划一次，或返回首页换个描述。'}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-[22px]">
                    <button
                      type="button"
                      disabled={retrying}
                      onClick={() => void retryFailedBuild()}
                      className="inline-flex items-center gap-1 rounded-lg border border-accent/35 bg-accent/15 px-2.5 py-1.5 text-[11px] font-medium text-accent transition hover:bg-accent/25 disabled:pointer-events-none disabled:opacity-45"
                    >
                      {retrying ? <LoaderCircle className="size-3 animate-spin" /> : <RotateCw className="size-3" />}
                      {retryDecision.kind === 'build' ? '重试构建' : '重新规划'}
                    </button>
                    {retryDecision.kind === 'build' && (
                      <button
                        type="button"
                        disabled={retrying}
                        onClick={() => void retryFailedBuild('replan')}
                        className="rounded-lg border border-line-2 bg-panel-2 px-2.5 py-1.5 text-[11px] text-muted transition hover:text-ink disabled:pointer-events-none disabled:opacity-45"
                      >
                        换个方案重规划
                      </button>
                    )}
                  </div>
                </div>
              )}
              {runError && (
                <div className="motion-msg-in flex items-start gap-2 rounded-xl border border-err/30 bg-err/10 px-3 py-2.5 text-xs text-err">
                  <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="leading-relaxed">{runError}</div>
                    {flow.errorTraceId && (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-err/80">
                        <span className="font-mono">traceId: {flow.errorTraceId.slice(0, 8)}</span>
                        <Link
                          href={`/debug?trace=${encodeURIComponent(flow.errorTraceId)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 underline decoration-err/40 underline-offset-2 hover:text-err"
                        >
                          查看链路调试 <ExternalLink className="size-3" />
                        </Link>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label="关闭"
                    onClick={() => dispatch({ type: 'run/clear-error' })}
                    className="text-err/70 hover:text-err"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
          </div>

          <Composer
            value={input}
            onChange={setInput}
            onSend={() => void sendEdit()}
            onStop={cancelRun}
            running={running}
            cancelling={cancelling}
            disabled={!hasVersions || project.status !== 'ready'}
            placeholder={
              editablePlan
                ? '请先在上方确认计划…'
                : project.status === 'ready'
                  ? '和 Mike 聊聊这个应用，或继续描述修改，例如：把主题换成暗色并加上搜索…'
                  : project.status === 'error'
                    ? '这次生成失败了，点击上方「重试构建」再试一次…'
                    : '应用处理中，完成后可以继续迭代…'
            }
            suggestions={suggestions}
            onSuggestion={handleSuggestion}
            onDismissSuggestions={() => setSuggestionsDismissed(true)}
            inputRef={composerRef}
          />
        </section>

        {/* Preview column */}
        <section className={cn('flex min-h-0 flex-col bg-[#08080c]', mobileView !== 'preview' && 'hidden lg:flex')}>
          <div className="flex h-12 flex-none items-center gap-2 border-b border-line bg-panel/60 px-2.5 sm:px-3">
            <div className="flex min-w-0 items-center gap-2">
              <span
                key={previewVersion?.id ?? 'none'}
                className="motion-pop rounded-md border border-line-2 bg-panel-2 px-1.5 py-0.5 font-mono text-[11px] text-ink"
              >
                v{previewVersion?.number ?? '–'}
              </span>
              {isPreviewingCurrent ? (
                <span className="hidden items-center gap-1.5 text-xs text-ok sm:inline-flex">
                  <span className="size-1.5 rounded-full bg-ok" />
                  当前版本
                </span>
              ) : previewVersion ? (
                <span className="hidden items-center gap-1.5 text-xs text-warn sm:inline-flex">
                  <History className="size-3" />
                  {project.status === 'verifying' ? '候选版本 · 自检中' : '历史版本'}
                </span>
              ) : null}
              <button
                type="button"
                aria-label="切换版本"
                aria-haspopup="dialog"
                onClick={() => setVersionDrawerOpen(true)}
                className="inline-flex items-center gap-1 rounded-md border border-line-2 bg-panel-2 px-1.5 py-1 font-mono text-[11px] text-muted transition hover:text-ink lg:hidden"
              >
                {previewVersion ? `v${previewVersion.number}` : '版本'}
                <ChevronDown className="size-3" />
              </button>
              {!isPreviewingCurrent && previewVersionId && project.status === 'ready' && (
                <button
                  type="button"
                  disabled={running}
                  onClick={() => void handleRollback(previewVersionId)}
                  className="rounded-lg border border-warn/35 bg-warn/10 px-2 py-1 text-[11px] font-medium text-warn transition hover:bg-warn/20 disabled:opacity-40"
                >
                  恢复此版本
                </button>
              )}
            </div>

            <div className="mx-auto hidden items-center gap-0.5 rounded-lg border border-line bg-bg/60 p-0.5 sm:flex">
              <button
                type="button"
                title="桌面视图"
                aria-label="桌面视图"
                onClick={() => setDevice('desktop')}
                className={cn(
                  'rounded-md p-1.5 transition',
                  device === 'desktop' ? 'bg-panel-3 text-ink' : 'text-dim hover:text-muted',
                )}
              >
                <Monitor className="size-4" />
              </button>
              <button
                type="button"
                title="手机视图"
                aria-label="手机视图"
                onClick={() => setDevice('mobile')}
                className={cn(
                  'rounded-md p-1.5 transition',
                  device === 'mobile' ? 'bg-panel-3 text-ink' : 'text-dim hover:text-muted',
                )}
              >
                <Smartphone className="size-4" />
              </button>
            </div>

            <div className="flex items-center gap-1">
              <IconButton title="刷新预览" onClick={() => setRefreshKey((k) => k + 1)} disabled={!iframeUrl}>
                <RotateCw className="size-4" />
              </IconButton>
              <IconButton title="查看源码" onClick={() => setCodeOpen(true)} disabled={!previewVersionId}>
                <Code2 className="size-4" />
              </IconButton>
              <a
                title="新窗口打开"
                aria-label="新窗口打开"
                href={iframeUrl ?? '#'}
                target="_blank"
                rel="noreferrer"
                className={cn(ICON_BTN, !iframeUrl && 'pointer-events-none opacity-35')}
              >
                <ExternalLink className="size-4" />
              </a>
              <div className="relative ml-1">
                <button
                  ref={publishBtnRef}
                  type="button"
                  onClick={() => setShareOpen((s) => !s)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-2.5 py-1.5 text-xs font-semibold text-bg transition hover:bg-white"
                >
                  <Share2 className="size-3.5" />
                  发布
                </button>
                {shareOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setShareOpen(false)} />
                    <div className="motion-pop scroll-thin absolute top-[calc(100%+8px)] right-0 z-40 max-h-[calc(100dvh-72px)] w-[min(86vw,360px)] overflow-y-auto rounded-xl border border-line-2 bg-panel-2 p-3.5 shadow-2xl">
                      <div className="flex items-center justify-between">
                        <div className="text-sm font-semibold">发布链接</div>
                        <button
                          type="button"
                          aria-label="关闭"
                          onClick={() => setShareOpen(false)}
                          className="text-dim hover:text-ink"
                        >
                          <X className="size-4" />
                        </button>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted">
                        任何拿到链接的人都能直接打开并使用这个应用（无需登录）。
                      </p>
                      <div
                        data-testid="share-card"
                        className={cn(
                          'mt-3 overflow-hidden rounded-xl border bg-bg/70 transition-colors',
                          copied ? 'border-ok/50 ring-1 ring-ok/30' : 'border-line',
                        )}
                      >
                        <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-line bg-white">
                          {previewThumbUrl ? (
                            <iframe
                              src={previewThumbUrl}
                              title="分享卡片预览"
                              sandbox="allow-scripts allow-same-origin"
                              tabIndex={-1}
                              className="pointer-events-none origin-top-left scale-[0.23] border-0"
                              style={{ width: 1440, height: 810 }}
                            />
                          ) : (
                            <div className="grid h-full w-full place-items-center bg-gradient-to-br from-accent/20 via-panel-2 to-accent-2/15 text-[11px] text-muted">
                              生成后即可预览分享卡片
                            </div>
                          )}
                          <span className="absolute top-2 left-2 rounded-full border border-white/15 bg-black/55 px-2 py-0.5 text-[10px] text-white backdrop-blur">
                            {project.publishMode === 'pinned' ? '固定版本' : '始终最新'} ·{' '}
                            {previewVersion ? `v${previewVersion.number}` : '—'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 px-2.5 py-2">
                          <LogoMark className="size-6 rounded-md" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-ink">{project.title}</div>
                            <div className="truncate font-mono text-[10px] text-dim">/p/{project.slug}</div>
                          </div>
                          <span className="shrink-0 rounded-full border border-line px-1.5 py-0.5 text-[10px] text-dim">
                            Nucleus
                          </span>
                        </div>
                      </div>
                      <div className="mt-3 flex items-center gap-1.5 rounded-lg border border-line bg-bg/70 p-1 pl-2.5">
                        <Link2 className="size-3.5 shrink-0 text-dim" />
                        <input
                          readOnly
                          value={shareUrl}
                          onFocus={(e) => e.currentTarget.select()}
                          className="min-w-0 flex-1 bg-transparent py-1 font-mono text-[11px] text-ink outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void copyShare()}
                          data-copied={copied ? 'true' : 'false'}
                          className={cn(
                            'inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:brightness-110',
                            copied ? 'motion-pop bg-ok text-bg' : 'bg-accent',
                          )}
                        >
                          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                          {copied ? '已复制' : '复制'}
                        </button>
                      </div>
                      <div className="mt-3 rounded-lg border border-line bg-bg/50 p-2.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-medium text-ink">发布模式</span>
                          <span className="text-[10px] text-dim">
                            当前发布：
                            {project.publishMode === 'pinned' ? `固定 v${pinnedVersion?.number ?? '–'}` : '始终最新'}
                          </span>
                        </div>
                        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            disabled={project.status !== 'ready'}
                            onClick={() => void setPublishMode('latest')}
                            className={cn(
                              'rounded-lg border px-2 py-1.5 text-left text-[11px] transition disabled:opacity-40',
                              project.publishMode === 'latest'
                                ? 'border-accent/50 bg-accent/10 text-ink'
                                : 'border-line text-muted hover:text-ink',
                            )}
                          >
                            <div className="font-medium">始终最新</div>
                            <div className="mt-0.5 text-[10px] text-dim">跟随当前版本</div>
                          </button>
                          <button
                            type="button"
                            disabled={project.status !== 'ready' || !previewVersionId}
                            onClick={() => void setPublishMode('pinned')}
                            className={cn(
                              'rounded-lg border px-2 py-1.5 text-left text-[11px] transition disabled:opacity-40',
                              project.publishMode === 'pinned'
                                ? 'border-accent/50 bg-accent/10 text-ink'
                                : 'border-line text-muted hover:text-ink',
                            )}
                          >
                            <div className="font-medium">固定版本</div>
                            <div className="mt-0.5 text-[10px] text-dim">
                              {pinnedVersion
                                ? `当前固定在 v${pinnedVersion.number}`
                                : `固定为 v${previewVersion?.number ?? '–'}`}
                            </div>
                          </button>
                        </div>
                      </div>
                      <div className="mt-3 flex items-center justify-between text-xs">
                        <a
                          href={shareUrl || '#'}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-accent hover:underline"
                        >
                          打开发布页 <ExternalLink className="size-3" />
                        </a>
                        <span className="text-[10px] text-dim">URL 不可猜测 · 匿名可访问</span>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 flex-col">
            <PreviewFrame
              iframeUrl={iframeUrl}
              device={device}
              revealTick={reveal && previewVersionId === reveal.versionId ? reveal.tick : null}
              versionLabel={previewVersion ? `v${previewVersion.number}` : null}
              status={project.status}
              awaitingApproval={editablePlan}
            >
              <StageRail steps={steps} visible={railVisible} onDismiss={dismissRail} />
              <ProbeHud
                key={flow.probeTick}
                phase={probeHud.phase}
                issues={probeHud.issues}
                windowMs={PROBE_WINDOW_MS}
                recheck={probeHud.recheck}
              />
            </PreviewFrame>
          </div>
        </section>
      </div>

      {traceOpen &&
        mounted &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
            onClick={() => setTraceOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="运行链路 traceId"
              data-testid="trace-dialog"
              className="motion-pop flex max-h-[80dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line-2 bg-panel shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Waypoints className="size-4 text-accent" />
                    运行链路 traceId
                  </div>
                  <p className="mt-0.5 text-[11px] text-dim">
                    traceId = runId · 一次用户动作一条链路；复制完整 traceId，或打开 Trace 调试（需 ADMIN_TOKEN）
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="关闭运行链路"
                  onClick={() => setTraceOpen(false)}
                  className="grid size-7 shrink-0 place-items-center rounded-lg text-dim transition hover:bg-panel-2 hover:text-ink"
                >
                  <X className="size-4" />
                </button>
              </div>
              <div className="scroll-thin flex-1 overflow-y-auto p-3">
                {traceRows.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-line-2 px-4 py-8 text-center text-xs text-dim">
                    暂无运行链路（发起一次生成 / 迭代 / 修复后出现）
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {traceRows.map((trace) => {
                      const active = trace.runId === project.activeRunId && trace.calls === 0;
                      return (
                        <li
                          key={trace.runId}
                          data-testid="trace-row"
                          className="rounded-xl border border-line bg-panel-2/60 p-2.5"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-medium text-ink">
                              {active ? '进行中' : traceActionLabel(trace.kinds)}
                            </span>
                            <span className="text-[10px] text-dim">
                              {new Date(trace.startedAt).toLocaleTimeString('zh-CN', { hour12: false })}
                              {trace.calls > 0 ? ` · ${trace.calls} 次调用` : ''}
                            </span>
                            <div className="ml-auto flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                data-testid="trace-copy"
                                onClick={() => void copyTraceId(trace.runId)}
                                className="inline-flex items-center gap-1 rounded-md border border-line-2 bg-panel px-2 py-1 text-[10px] text-muted transition hover:text-ink"
                              >
                                <Copy className="size-3" />
                                复制 traceId
                              </button>
                              <Link
                                href={`/debug?trace=${encodeURIComponent(trace.runId)}`}
                                target="_blank"
                                rel="noreferrer"
                                data-testid="trace-open-debug"
                                className="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-accent/10 px-2 py-1 text-[10px] text-accent-2 transition hover:bg-accent/15"
                              >
                                Trace 调试
                                <ExternalLink className="size-3" />
                              </Link>
                            </div>
                          </div>
                          <div className="mt-1.5 font-mono text-[10px] break-all text-muted">{trace.runId}</div>
                          {trace.kinds.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {trace.kinds.map((kind) => (
                                <span
                                  key={kind}
                                  className="rounded border border-line-2 bg-panel px-1.5 py-0.5 text-[10px] text-dim"
                                >
                                  {TRACE_KIND_LABELS[kind]}
                                </span>
                              ))}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
      {codeOpen && previewVersion && (
        <CodeModal version={previewVersion} title={project.title} onClose={() => setCodeOpen(false)} />
      )}
      {compare && compareFrom && compareTo && (
        <VersionCompareModal
          fromVersion={compareFrom}
          toVersion={compareTo}
          title={compare.title}
          issues={compare.issues}
          onClose={() => setCompare(null)}
        />
      )}
      {versionDrawerOpen &&
        mounted &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end bg-black/60 lg:hidden"
            onClick={() => setVersionDrawerOpen(false)}
          >
            <div
              role="dialog"
              aria-label="版本时间线"
              className="motion-page-enter max-h-[72dvh] w-full overflow-hidden rounded-t-2xl border-t border-line-2 bg-panel p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="text-sm font-semibold">
                  版本时间线 <span className="text-[11px] font-normal text-dim">共 {versions.length} 个版本</span>
                </div>
                <button
                  type="button"
                  aria-label="关闭版本抽屉"
                  onClick={() => setVersionDrawerOpen(false)}
                  className="grid size-7 place-items-center rounded-lg text-dim transition hover:bg-panel-2 hover:text-ink"
                >
                  <X className="size-4" />
                </button>
              </div>
              <div className="scroll-thin max-h-[56dvh] overflow-y-auto">
                <VersionFilmstrip
                  versions={versions}
                  currentVersionId={project.currentVersionId}
                  previewVersionId={previewVersionId}
                  showHoverPreview={false}
                  onPreview={(id) => {
                    dispatch({ type: 'preview/select', versionId: id });
                    setVersionDrawerOpen(false);
                    setMobileView('preview');
                  }}
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
