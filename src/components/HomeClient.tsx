'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  Check,
  CircleAlert,
  Copy,
  ExternalLink,
  HeartPulse,
  Kanban,
  Layers,
  LoaderCircle,
  Pencil,
  Plane,
  Sparkles,
  Square,
  Trash2,
  Wallet,
  Waypoints,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { ProjectDTO, SSEEvent } from '@/lib/types';
import { streamPost } from '@/lib/client/sse';
import { versionRawUrl } from '@/lib/client/preview';
import { navigateWithTransition } from '@/lib/client/viewTransition';
import { formatRunError } from '@/lib/view/copy';
import { cn, copyToClipboard, timeAgo } from '@/lib/client-utils';
import { Logo, ModeBadge } from '@/components/Brand';
import { AgentBadge } from '@/components/agent/AgentBadge';
import { Starfield } from '@/components/motion/Starfield';
import { LaunchSequence, type LaunchActiveState } from '@/components/studio/LaunchSequence';
import { toast } from '@/components/studio/toast';

interface LlmInfo {
  mode: 'mock' | 'live';
  model: string;
}

const EXAMPLES: { icon: LucideIcon; label: string; promise: string; prompt: string }[] = [
  {
    icon: Wallet,
    label: '财务看板',
    promise: '账户 / 预算 / 图表',
    prompt:
      '做一个个人财务看板，支持多账户余额、收支流水录入、分类筛选与搜索、月度预算进度、月度收支趋势图和分类占比图，数据用 localStorage 持久化，支持导出 JSON 与重置示例数据',
  },
  {
    icon: Kanban,
    label: '项目看板',
    promise: '三列 / 筛选 / 进度',
    prompt:
      '做一个团队项目看板，支持待办、进行中、完成三列任务流转，任务可编辑标题、优先级、负责人和截止日期，支持标签筛选与关键词搜索，顶部展示各列数量与完成率进度条，数据保存在浏览器本地',
  },
  {
    icon: BookOpen,
    label: '学习计划',
    promise: '翻卡 / 复习 / 统计',
    prompt:
      '做一个间隔重复学习计划器，支持创建卡组和问答卡片，按今天到期队列复习（翻面看答案、标记记住或忘记），统计正确率与连续打卡天数，用热力图展示近 30 天学习记录，数据用 localStorage 保存',
  },
  {
    icon: HeartPulse,
    label: '习惯打卡',
    promise: '打卡 / 连续 / 趋势',
    prompt:
      '做一个习惯打卡与健康周报应用，支持添加喝水、运动和阅读等多个习惯，每日打卡并记录数值，展示连续天数、周目标完成进度环、近 7 天趋势柱状图和本月打卡热力图，数据保存在浏览器本地',
  },
  {
    icon: Plane,
    label: '旅行规划',
    promise: '行程 / 预算 / 清单',
    prompt:
      '做一个旅行行程规划器，支持按天添加景点、交通和住宿安排，维护费用预算清单并自动汇总总花费，提供可勾选的打包清单和按类型筛选的行程时间轴，全部数据用 localStorage 持久化',
  },
];

interface HomeThreadMsg {
  role: 'user' | 'assistant';
  content: string;
}

const STATUS_BADGE: Partial<Record<ProjectDTO['status'], { label: string; cls: string }>> = {
  planning: { label: '规划中', cls: 'bg-warn/15 text-warn' },
  awaiting_approval: { label: '待确认计划', cls: 'bg-accent/15 text-accent' },
  building: { label: '构建中', cls: 'bg-warn/15 text-warn' },
  verifying: { label: '运行时自检中', cls: 'bg-warn/15 text-warn' },
  healing: { label: '自动修复中', cls: 'bg-warn/15 text-warn' },
  error: { label: '失败', cls: 'bg-err/15 text-err' },
};

export default function HomeClient({ llmMode }: { llmMode: LlmInfo }) {
  const router = useRouter();
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<'review' | 'fast'>('review');
  const [creating, setCreating] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [active, setActive] = useState<LaunchActiveState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorTraceId, setErrorTraceId] = useState<string | null>(null);
  const [homeThread, setHomeThread] = useState<HomeThreadMsg[]>([]);
  const [chatRunning, setChatRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [mine, setMine] = useState<ProjectDTO[]>([]);
  const [seeds, setSeeds] = useState<ProjectDTO[]>([]);
  const [latestTraceIds, setLatestTraceIds] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [renameTarget, setRenameTarget] = useState<ProjectDTO | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectDTO | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const startedAtRef = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pidRef = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/projects', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data: { mine?: ProjectDTO[]; seeds?: ProjectDTO[]; latestTraceIds?: Record<string, string> }) => {
        if (!alive) return;
        setMine(data.mine ?? []);
        setSeeds(data.seeds ?? []);
        setLatestTraceIds(data.latestTraceIds ?? {});
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!creating) return;
    const id = window.setInterval(() => setElapsed(Date.now() - startedAtRef.current), 150);
    return () => window.clearInterval(id);
  }, [creating]);

  useEffect(() => {
    if (!renameTarget && !deleteTarget) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (renameBusy || deleteBusy) return;
      setRenameTarget(null);
      setDeleteTarget(null);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [renameTarget, deleteTarget, renameBusy, deleteBusy]);

  async function submit(raw?: string) {
    const text = (raw ?? prompt).trim();
    if (creating) return;
    if (text.length < 2) {
      setError('先写下你想做的应用吧（至少 2 个字）');
      textareaRef.current?.focus();
      return;
    }
    setError(null);
    setErrorTraceId(null);
    setStopping(false);
    setCreating(true);
    setChatRunning(true);
    setActive(null);
    setHomeThread((prev) => [...prev, { role: 'user', content: text }, { role: 'assistant', content: '' }]);
    setElapsed(0);
    startedAtRef.current = Date.now();
    pidRef.current = null;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const idemKey = crypto.randomUUID();

    let failedMessage: string | null = null;
    let failedTraceId: string | null = null;
    let navigated = false;
    let chatIntent = false;
    let chatText = '';
    let chatFinished = false;
    let pendingPairDropped = false;
    const dropPendingPair = () => {
      if (pendingPairDropped) return;
      pendingPairDropped = true;
      setHomeThread((prev) => prev.slice(0, Math.max(0, prev.length - 2)));
    };
    const dropEmptyAssistant = () => {
      setHomeThread((prev) => {
        const next = [...prev];
        const last = next[next.length - 1];
        if (last?.role === 'assistant' && !last.content.trim()) next.pop();
        return next;
      });
    };
    const finishChat = () => {
      if (chatFinished || navigated) return;
      chatFinished = true;
      setStopping(false);
      setCreating(false);
      setChatRunning(false);
      if (failedMessage) {
        setError(failedMessage);
        setErrorTraceId(failedTraceId);
        if (!chatText.trim()) dropEmptyAssistant();
      } else if (!chatText.trim()) {
        setError('没有收到回复，请重试');
        dropEmptyAssistant();
      } else {
        setPrompt('');
      }
    };
    const go = (pid: string) => {
      if (navigated) return;
      navigated = true;
      navigateWithTransition(router, `/project/${pid}`);
    };

    try {
      const res = await streamPost(
        '/api/projects',
        { prompt: text, mode },
        {
          signal: ctrl.signal,
          headers: { 'Idempotency-Key': idemKey },
          onResponse: (r) => {
            const pid = r.headers.get('x-project-id');
            if (pid) pidRef.current = pid;
          },
          onEvent: (ev: SSEEvent) => {
            if (ev.type === 'project') {
              dropPendingPair();
              setChatRunning(false);
              pidRef.current = ev.project.id;
            } else if (ev.type === 'stage') {
              setActive((prev) => {
                const base: LaunchActiveState = prev ?? { stages: [], triage: null, plan: null, text: '' };
                const others = base.stages.filter((s) => s.agent !== ev.agent);
                return {
                  ...base,
                  stages: [
                    ...others,
                    { agent: ev.agent, label: ev.label, status: ev.status === 'done' ? 'done' : 'run' },
                  ],
                };
              });
            } else if (ev.type === 'triage') {
              setActive((prev) => {
                const base = prev ?? { stages: [], triage: null, plan: null, text: '' };
                return {
                  ...base,
                  triage: { complexity: ev.complexity, roles: ev.roles, skipped: ev.skipped, summary: ev.summary },
                };
              });
            } else if (ev.type === 'plan_draft') {
              setActive((prev) =>
                prev ? { ...prev, plan: ev.plan } : { stages: [], triage: null, plan: ev.plan, text: '' },
              );
            } else if (ev.type === 'intent') {
              if (ev.intent === 'chat') {
                chatIntent = true;
                pendingPairDropped = true;
                setChatRunning(true);
              }
            } else if (ev.type === 'delta') {
              if (chatIntent) {
                chatText += ev.text;
                const snapshot = chatText.slice(-16000);
                setHomeThread((prev) => {
                  const next = [...prev];
                  for (let i = next.length - 1; i >= 0; i -= 1) {
                    if (next[i]?.role === 'assistant') {
                      next[i] = { role: 'assistant', content: snapshot };
                      break;
                    }
                  }
                  return next;
                });
              } else {
                setActive((prev) => (prev ? { ...prev, text: (prev.text + ev.text).slice(-160000) } : prev));
              }
            } else if (ev.type === 'chat_done') {
              finishChat();
            } else if (ev.type === 'probe_request') {
              if (pidRef.current) go(pidRef.current);
            } else if (ev.type === 'error') {
              failedMessage = formatRunError(ev.code, ev.message);
              failedTraceId = ev.traceId ?? null;
            } else if (ev.type === 'done') {
              if (ev.status === 'awaiting_approval' || ev.status === 'verifying' || ev.status === 'ready') {
                go(ev.projectId);
              } else {
                dropPendingPair();
                setChatRunning(false);
                setStopping(false);
                setCreating(false);
                setError(failedMessage ?? '生成失败，请重试');
                setErrorTraceId(failedTraceId);
              }
            }
          },
        },
      );
      if (chatIntent) finishChat();
      else if (!pendingPairDropped) {
        dropPendingPair();
        setChatRunning(false);
      }
      const json = res.json as { projectId?: string } | undefined;
      if (json?.projectId) go(json.projectId);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setError(formatRunError('CANCELLED', '已取消生成'));
        toast.info('已取消本次生成 · 若占用每日额度将自动返还');
      } else {
        setError(err instanceof Error ? err.message : '生成失败，请重试');
      }
      if (!pendingPairDropped) dropPendingPair();
      if (chatIntent && !chatText.trim()) dropEmptyAssistant();
      setChatRunning(false);
      setStopping(false);
      setCreating(false);
    }
  }

  function stop() {
    if (stopping) return;
    setStopping(true);
    toast.info(chatRunning ? '正在停止回复…' : '正在取消本次生成…');
    if (pidRef.current) {
      void fetch(`/api/projects/${pidRef.current}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }).catch(() => {});
    }
    abortRef.current?.abort();
  }

  function openRename(project: ProjectDTO) {
    setRenameTarget(project);
    setRenameDraft(project.title);
    setRenameError(null);
  }

  async function submitRename() {
    if (!renameTarget || renameBusy) return;
    const title = renameDraft.replace(/\s+/g, ' ').trim();
    if (!title) {
      setRenameError('项目名称不能为空');
      return;
    }
    if (title.length > 60) {
      setRenameError('项目名称最多 60 个字符');
      return;
    }
    if (title === renameTarget.title) {
      setRenameTarget(null);
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      const res = await fetch(`/api/projects/${renameTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: { message?: string };
        project?: ProjectDTO;
      } | null;
      if (!res.ok) {
        setRenameError(data?.error?.message ?? `重命名失败（${res.status}）`);
        return;
      }
      const updated = data?.project;
      const targetId = renameTarget.id;
      setMine((prev) =>
        prev.map((p) =>
          p.id === targetId
            ? updated && updated.id === targetId
              ? updated
              : { ...p, title, updatedAt: Date.now() }
            : p,
        ),
      );
      setRenameTarget(null);
      toast.success('项目已重命名');
    } catch {
      setRenameError('重命名失败，请检查网络');
    } finally {
      setRenameBusy(false);
    }
  }

  async function submitDelete() {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    const targetId = deleteTarget.id;
    try {
      const res = await fetch(`/api/projects/${targetId}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) {
        const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setDeleteError(data?.error?.message ?? `删除失败（${res.status}）`);
        return;
      }
      setMine((prev) => prev.filter((p) => p.id !== targetId));
      setLatestTraceIds((prev) => {
        if (!(targetId in prev)) return prev;
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      setDeleteTarget(null);
      toast.success('项目已删除');
    } catch {
      setDeleteError('删除失败，请检查网络');
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div className="relative min-h-screen overflow-x-hidden">
      <div className="pointer-events-none absolute inset-0 bg-hero-glow" />
      <div className="pointer-events-none absolute inset-0 bg-dots opacity-40 [mask-image:linear-gradient(to_bottom,black,transparent_55%)]" />
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[560px] overflow-hidden [mask-image:radial-gradient(ellipse_at_50%_30%,black_20%,transparent_75%)]"
        aria-hidden="true"
      >
        <Starfield className="h-full w-full" count={120} opacity={0.45} />
      </div>

      <header className="relative z-10 mx-auto flex max-w-5xl items-center justify-between px-5 py-5">
        <Link href="/" className="transition-opacity hover:opacity-90">
          <Logo />
        </Link>
        <div className="flex items-center gap-3">
          <Link href="/billing" className="text-xs text-dim transition hover:text-muted">
            积分 / 充值
          </Link>
          <Link href="/admin" className="text-xs text-dim transition hover:text-muted">
            线上运维台
          </Link>
          <ModeBadge llm={llmMode} />
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-5xl px-5 pb-24">
        {/* Hero */}
        <section className="motion-page-enter mx-auto max-w-3xl pt-8 pb-8 text-center sm:pt-14">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-line bg-panel/70 px-3 py-1 text-xs text-muted backdrop-blur">
            <span className="size-1.5 rounded-full bg-ok" />多 Agent 协作 · 分诊 → 计划审批 → 构建 → 自检 / 自愈
          </div>
          <h1 className="text-4xl leading-[1.12] font-semibold tracking-tight text-balance sm:text-5xl">
            把一句话，
            <br className="sm:hidden" />
            <span className="text-gradient">变成真正能用的网页应用</span>
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-[15px] leading-relaxed text-pretty text-muted">
            Mike 分诊组队，Emma / Bob 出方案，你确认后 Alex 构建并自检；运行时错误自动修复。每一步可见、可回退、可度量。
          </p>
        </section>

        {/* Composer（focus 时环形流光描边） */}
        <section className="motion-page-enter mx-auto max-w-3xl" style={{ animationDelay: '60ms' }}>
          <div
            className="composer-glow relative overflow-hidden rounded-2xl bg-line/80 p-px shadow-[0_24px_70px_-36px_rgba(139,108,255,.55)]"
            data-active={creating ? 'true' : undefined}
          >
            <div className="composer-glow-ring" aria-hidden="true" />
            <div className="relative rounded-[15px] bg-panel/95 p-2 backdrop-blur">
              <textarea
                ref={textareaRef}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void submit();
                  }
                }}
                rows={3}
                disabled={creating}
                placeholder="描述你想做的应用，或直接和我聊聊；例如：一个支持多账户、预算进度和分类图表的个人财务看板…"
                className="w-full resize-none bg-transparent px-3 py-2.5 text-[15px] leading-relaxed text-ink outline-none placeholder:text-dim disabled:opacity-60"
              />
              <div className="flex items-center justify-between gap-2 px-1.5 pb-1">
                <div className="flex items-center gap-1 rounded-lg border border-line bg-bg/60 p-0.5 text-xs">
                  <button
                    type="button"
                    disabled={creating}
                    onClick={() => setMode('review')}
                    className={cn(
                      'rounded-md px-2.5 py-1 transition',
                      mode === 'review' ? 'bg-panel-3 text-ink' : 'text-dim hover:text-muted',
                    )}
                    title="先产出可编辑计划，确认后再构建"
                  >
                    计划确认
                  </button>
                  <button
                    type="button"
                    disabled={creating}
                    onClick={() => setMode('fast')}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition',
                      mode === 'fast' ? 'bg-panel-3 text-ink' : 'text-dim hover:text-muted',
                    )}
                    title="自动批准计划，一步直达构建"
                  >
                    <Zap className="size-3" />
                    一步直达
                  </button>
                </div>
                {creating ? (
                  <button
                    type="button"
                    onClick={stop}
                    disabled={stopping}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-line-2 bg-panel-2 px-4 py-2 text-sm font-medium text-muted transition hover:border-err/40 hover:text-err disabled:cursor-wait disabled:opacity-70"
                  >
                    {stopping ? (
                      <LoaderCircle className="size-3.5 animate-spin" />
                    ) : (
                      <Square className="size-3.5 fill-current" />
                    )}
                    {stopping ? '正在取消…' : '停止生成'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void submit()}
                    className="btn-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold text-white transition disabled:opacity-50"
                  >
                    <Sparkles className="size-4" />
                    生成应用
                    <ArrowRight className="size-4" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 灵感种子（对话进行中收起，保持对话聚焦） */}
          {homeThread.length === 0 && (
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {EXAMPLES.map((ex, index) => {
                const Icon = ex.icon;
                return (
                  <button
                    key={ex.label}
                    type="button"
                    disabled={creating}
                    onClick={() => {
                      setPrompt(ex.prompt);
                      setError(null);
                      setErrorTraceId(null);
                      textareaRef.current?.focus();
                    }}
                    title={ex.prompt}
                    style={{ animationDelay: `${120 + index * 40}ms` }}
                    className="motion-page-enter group flex items-center gap-2.5 rounded-xl border border-line bg-panel/70 px-3 py-2.5 text-left transition hover:-translate-y-0.5 hover:border-accent/40 hover:bg-accent/10 disabled:opacity-50"
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-line bg-bg/60 text-accent transition group-hover:scale-105">
                      <Icon className="size-3.5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-ink">{ex.label}</span>
                      <span className="block truncate text-[10px] text-dim" aria-hidden="true">
                        {ex.promise}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* 原地 LaunchSequence：提交后不跳空白页，小队按阶段推进 */}
          {creating && !chatRunning && <LaunchSequence active={active} mode={mode} elapsedMs={elapsed} />}

          {homeThread.length > 0 && !(creating && !chatRunning) && (
            <section
              data-testid="home-chat-thread"
              aria-live="polite"
              className="motion-msg-in mt-4 rounded-2xl border border-line bg-panel/90 p-4 shadow-[var(--shadow-card)] backdrop-blur"
            >
              <div className="flex items-center gap-2">
                <AgentBadge agent="mike" state={chatRunning ? 'thinking' : 'done'} size={22} sub="项目助理" />
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => {
                    setHomeThread([]);
                    setError(null);
                    setErrorTraceId(null);
                    setPrompt('');
                    textareaRef.current?.focus();
                  }}
                  className="ml-auto rounded-md px-2 py-1 text-[11px] text-muted transition hover:bg-panel-2 hover:text-ink disabled:opacity-40"
                >
                  重新开始
                </button>
              </div>
              <div className="mt-3 space-y-2.5">
                {homeThread.map((m, index) =>
                  m.role === 'user' ? (
                    <div key={index} data-role="user" className="flex justify-end">
                      <div className="max-w-[88%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-accent/25 bg-accent/15 px-3.5 py-2.5 text-[13px] leading-relaxed text-ink">
                        {m.content}
                      </div>
                    </div>
                  ) : (
                    <div key={index} data-role="assistant" className="flex justify-start">
                      <div className="max-w-[92%] rounded-2xl rounded-bl-md border border-line bg-panel-2 px-3.5 py-2.5 text-[13px] leading-relaxed text-ink">
                        {m.content ? (
                          <span className="whitespace-pre-wrap break-words">
                            {m.content}
                            {chatRunning && index === homeThread.length - 1 && (
                              <span className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-accent" />
                            )}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                            <LoaderCircle className="size-3.5 animate-spin" />
                            正在思考…
                          </span>
                        )}
                      </div>
                    </div>
                  ),
                )}
              </div>
            </section>
          )}

          {error && (
            <div className="animate-fade-up mt-4 flex items-start gap-2.5 rounded-xl border border-err/30 bg-err/10 px-3.5 py-3 text-sm text-err">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="leading-relaxed">{error}</div>
                {errorTraceId && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-err/80">
                    <span className="font-mono">traceId: {errorTraceId.slice(0, 8)}</span>
                    <Link
                      href={`/debug?trace=${encodeURIComponent(errorTraceId)}`}
                      className="inline-flex items-center gap-0.5 underline decoration-err/40 underline-offset-2 hover:text-err"
                    >
                      查看链路调试 <ExternalLink className="size-3" />
                    </Link>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setErrorTraceId(null);
                }}
                className="text-xs text-err/70 hover:text-err"
              >
                关闭
              </button>
            </div>
          )}
        </section>

        {/* Gallery (seeds) */}
        {seeds.length > 0 && (
          <section className="mt-16">
            <div className="mb-4 flex items-end justify-between">
              <div>
                <h2 className="text-lg font-semibold tracking-tight">灵感示例</h2>
                <p className="mt-0.5 text-xs text-muted">由同一套流水线生成的真实项目，点进去可以继续对话迭代</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {seeds.map((p) => (
                <ProjectCard key={p.id} project={p} badge="示例" />
              ))}
            </div>
          </section>
        )}

        {/* My projects */}
        <section className="mt-14">
          <div className="mb-4 flex items-end justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">我的项目</h2>
              <p className="mt-0.5 text-xs text-muted">无需注册，项目按当前浏览器匿名保存</p>
            </div>
          </div>
          {loading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="overflow-hidden rounded-2xl border border-line bg-panel">
                  <div className="shimmer aspect-[16/10]" />
                  <div className="space-y-2 p-3.5">
                    <div className="shimmer h-4 w-1/2 rounded" />
                    <div className="shimmer h-3 w-4/5 rounded" />
                  </div>
                </div>
              ))}
            </div>
          ) : mine.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line-2 bg-panel/40 px-6 py-12 text-center">
              <Sparkles className="size-6 text-accent" />
              <div className="text-sm font-medium text-ink">还没有项目</div>
              <div className="max-w-sm text-xs leading-relaxed text-muted">
                从上面输入一个想法开始——生成的每个项目都会出现在这里，刷新或下次打开都还在。
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {mine.map((p) => (
                <ProjectCard
                  key={p.id}
                  project={p}
                  latestRunId={latestTraceIds[p.id]}
                  onRename={openRename}
                  onDelete={(item) => {
                    setDeleteTarget(item);
                    setDeleteError(null);
                  }}
                />
              ))}
            </div>
          )}
        </section>
      </main>

      <footer className="relative z-10 border-t border-line/70 py-6 text-center text-xs text-dim">
        Nucleus v1.0 · 受约束的多 Agent · 计划审批 · 运行自检 · 可观测闭环
      </footer>

      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!renameBusy) setRenameTarget(null);
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label="重命名项目"
            className="motion-pop w-full max-w-sm rounded-2xl border border-line-2 bg-panel p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void submitRename();
            }}
          >
            <h2 className="text-sm font-semibold">重命名项目</h2>
            <p className="mt-1 text-xs text-dim">只修改展示名称，不影响已发布链接与历史版本。</p>
            <input
              value={renameDraft}
              onChange={(e) => {
                setRenameDraft(e.target.value);
                if (renameError) setRenameError(null);
              }}
              maxLength={60}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              aria-label="项目名称"
              placeholder="输入项目名称"
              className="mt-3 w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm text-ink outline-none placeholder:text-dim focus:border-accent/60"
            />
            <div className="mt-1 flex min-h-[16px] items-center justify-between gap-2 text-[11px]">
              <span className="text-err">{renameError ?? ''}</span>
              <span className="shrink-0 font-mono text-dim">{renameDraft.trim().length}/60</span>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                disabled={renameBusy}
                onClick={() => setRenameTarget(null)}
                className="rounded-lg border border-line-2 bg-panel-2 px-3 py-1.5 text-xs text-muted transition hover:text-ink disabled:opacity-40"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={renameBusy || !renameDraft.trim()}
                className="btn-gradient inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
              >
                {renameBusy && <LoaderCircle className="size-3.5 animate-spin" />}
                保存
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!deleteBusy) setDeleteTarget(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="删除项目"
            className="motion-pop w-full max-w-sm rounded-2xl border border-line-2 bg-panel p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-err">
              <CircleAlert className="size-4" />
              删除项目？
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              将永久删除「<span className="text-ink">{deleteTarget.title}</span>
              」及其全部版本、对话与运行记录，删除后不可恢复。
            </p>
            {deleteError && <div className="mt-2 text-xs text-err">{deleteError}</div>}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                disabled={deleteBusy}
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-line-2 bg-panel-2 px-3 py-1.5 text-xs text-muted transition hover:text-ink disabled:opacity-40"
              >
                取消
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => void submitDelete()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-err/90 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-err disabled:opacity-40"
              >
                {deleteBusy && <LoaderCircle className="size-3.5 animate-spin" />}
                永久删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ProjectCard({
  project,
  badge,
  latestRunId,
  onRename,
  onDelete,
}: {
  project: ProjectDTO;
  badge?: string;
  /** 最近一次运行的 traceId（= runId） */
  latestRunId?: string;
  onRename?: (project: ProjectDTO) => void;
  onDelete?: (project: ProjectDTO) => void;
}) {
  const status = STATUS_BADGE[project.status];
  const manageable = Boolean(onRename && onDelete);
  const [traceCopied, setTraceCopied] = useState(false);

  async function copyTraceId() {
    if (!latestRunId) return;
    const ok = await copyToClipboard(latestRunId);
    if (ok) {
      setTraceCopied(true);
      toast.success('traceId 已复制');
      window.setTimeout(() => setTraceCopied(false), 1500);
    } else {
      toast.error('复制失败，请手动复制');
    }
  }

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-2xl border border-line bg-panel transition-all duration-200 hover:-translate-y-0.5 hover:border-line-2 hover:bg-panel-2 hover:shadow-[0_16px_40px_-24px_rgba(139,108,255,.5)]">
      {manageable && (
        <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
          <button
            type="button"
            aria-label={`重命名 ${project.title}`}
            title="重命名"
            onClick={() => onRename?.(project)}
            className="grid size-7 place-items-center rounded-lg border border-white/15 bg-black/55 text-white opacity-85 backdrop-blur transition hover:bg-black/80 hover:opacity-100"
          >
            <Pencil className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={`删除 ${project.title}`}
            title="删除"
            onClick={() => onDelete?.(project)}
            className="grid size-7 place-items-center rounded-lg border border-white/15 bg-black/55 text-white opacity-85 backdrop-blur transition hover:bg-err/90 hover:opacity-100"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      )}
      <Link href={`/project/${project.id}`} className="flex flex-1 flex-col">
        <div className="relative aspect-[16/10] overflow-hidden border-b border-line bg-white">
          {project.currentVersionId ? (
            <iframe
              src={versionRawUrl(project.currentVersionId, { bridge: false })}
              title={`${project.title} 预览`}
              sandbox="allow-scripts allow-same-origin"
              loading="lazy"
              tabIndex={-1}
              className="pointer-events-none origin-top-left scale-[0.26] border-0"
              style={{ width: 1280, height: 800 }}
            />
          ) : (
            <div className="grid h-full w-full place-items-center bg-panel-2 text-xs text-dim">
              {project.status === 'error' ? '暂无预览' : '生成中…'}
            </div>
          )}
          {badge ? (
            <span className="absolute top-2.5 left-2.5 rounded-full border border-white/20 bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur">
              {badge}
            </span>
          ) : null}
        </div>
        <div className="flex flex-1 flex-col gap-1.5 p-3.5">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold text-ink">{project.title}</h3>
            {status && (
              <span className={cn('ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px]', status.cls)}>
                {status.label}
              </span>
            )}
          </div>
          <p className="line-clamp-2 text-xs leading-relaxed text-muted">{project.initialPrompt}</p>
          <div className="mt-auto flex items-center justify-between pt-1.5 text-[11px] text-dim">
            <span className="inline-flex items-center gap-1">
              <Layers className="size-3" /> {project.versionCount} 个版本
            </span>
            <span suppressHydrationWarning>{timeAgo(project.updatedAt)}</span>
          </div>
        </div>
      </Link>
      {manageable && latestRunId && (
        <div
          className="flex items-center gap-2 border-t border-line/80 bg-panel/60 px-3 py-2 text-[10px] text-dim"
          data-testid={`project-trace-${project.id}`}
        >
          <span className="inline-flex min-w-0 items-center gap-1 font-mono" title={latestRunId}>
            <Waypoints className="size-3 shrink-0 text-accent" />
            <span className="truncate">traceId {latestRunId.slice(0, 8)}</span>
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void copyTraceId()}
              aria-label={`复制 ${project.title} 的 traceId`}
              title="复制完整 traceId"
              data-testid={`copy-trace-${project.id}`}
              className="grid size-6 place-items-center rounded-md border border-line-2 bg-panel-2 text-muted transition hover:text-ink"
            >
              {traceCopied ? <Check className="size-3 text-ok" /> : <Copy className="size-3" />}
            </button>
            <Link
              href={`/debug?trace=${encodeURIComponent(latestRunId)}`}
              target="_blank"
              rel="noreferrer"
              aria-label={`查看 ${project.title} 最近链路`}
              title="打开 Trace 调试"
              data-testid={`open-trace-${project.id}`}
              className="grid size-6 place-items-center rounded-md border border-line-2 bg-panel-2 text-muted transition hover:text-ink"
            >
              <ExternalLink className="size-3" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
