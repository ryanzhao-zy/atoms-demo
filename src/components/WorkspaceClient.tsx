'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronLeft,
  CircleAlert,
  Code2,
  Copy,
  Download,
  ExternalLink,
  History,
  Layers,
  Link2,
  LoaderCircle,
  Monitor,
  Pencil,
  RotateCw,
  Share2,
  Smartphone,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { AgentId, MessageDTO, Plan, ProjectDetailDTO, ProjectDTO, SSEEvent, VersionMetaDTO } from '@/lib/types';
import { AGENT_LABELS } from '@/lib/types';
import { streamPost } from '@/lib/client/sse';
import { getPreviewOrigin } from '@/lib/client/preview';
import { cn, copyToClipboard, formatDuration, formatTokens, timeAgo } from '@/lib/client-utils';
import { LogoMark, ModeBadge } from '@/components/Brand';

interface ActiveRun {
  kind: 'edit' | 'heal';
  agent: AgentId;
  text: string;
  label: string;
}

const KIND_META: Record<VersionMetaDTO['kind'], { label: string; icon: typeof Sparkles; tone: string }> = {
  initial: { label: '初始生成', icon: Sparkles, tone: 'text-accent bg-accent/15' },
  edit: { label: '迭代修改', icon: Pencil, tone: 'text-sky-300 bg-sky-400/10' },
  heal: { label: '自动修复', icon: Wrench, tone: 'text-ok bg-ok/10' },
};

const QUICK_EDITS = ['换成暗色主题', '优化视觉与动效细节', '加一个搜索框'];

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

export default function WorkspaceClient({
  initial,
  llmMode,
}: {
  initial: ProjectDetailDTO;
  llmMode: { mode: 'mock' | 'live'; model: string };
}) {
  const router = useRouter();
  const [project, setProject] = useState<ProjectDTO>(initial.project);
  const [messages, setMessages] = useState<MessageDTO[]>(initial.messages);
  const [versions, setVersions] = useState<VersionMetaDTO[]>(initial.versions);
  const [previewVersionId, setPreviewVersionId] = useState<string | null>(
    initial.project.currentVersionId ?? initial.versions[initial.versions.length - 1]?.id ?? null,
  );
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [refreshKey, setRefreshKey] = useState(0);
  const [codeOpen, setCodeOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [input, setInput] = useState('');
  const [run, setRun] = useState<ActiveRun | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [previewOrigin, setPreviewOrigin] = useState('');
  const [pageOrigin, setPageOrigin] = useState('');

  const running = run !== null;
  const versionsById = useMemo(() => {
    const map: Record<string, VersionMetaDTO> = {};
    for (const v of versions) map[v.id] = v;
    return map;
  }, [versions]);
  const previewVersion = previewVersionId ? versionsById[previewVersionId] : undefined;
  const isPreviewingCurrent = Boolean(previewVersionId && previewVersionId === project.currentVersionId);
  const shareUrl = pageOrigin ? `${pageOrigin}/p/${project.slug}` : '';
  const iframeUrl = mounted && previewVersionId ? `${previewOrigin}/api/versions/${previewVersionId}/raw?bridge=1&r=${refreshKey}` : null;

  const stateRef = useRef({ project, versions, previewVersionId, run });
  stateRef.current = { project, versions, previewVersionId, run };
  const healingRef = useRef<string | null>(null);
  const healTimerRef = useRef<number | null>(null);
  const streamRef = useRef<HTMLPreElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const runStartRef = useRef(0);

  useEffect(() => {
    setPreviewOrigin(getPreviewOrigin());
    setPageOrigin(window.location.origin);
    setMounted(true);
  }, []);

  const refreshDetail = useCallback(async () => {
    const res = await fetch(`/api/projects/${project.id}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as ProjectDetailDTO;
    setProject(data.project);
    setMessages(data.messages);
    setVersions(data.versions);
  }, [project.id]);

  // 计时
  useEffect(() => {
    if (!running) {
      setElapsed(0);
      return;
    }
    runStartRef.current = Date.now();
    const id = window.setInterval(() => setElapsed(Date.now() - runStartRef.current), 150);
    return () => window.clearInterval(id);
  }, [running]);

  // 首屏/首次生成尚未完成时轮询详情
  useEffect(() => {
    if (project.status !== 'generating' || running || versions.length > 0) return;
    const id = window.setInterval(() => {
      void refreshDetail().catch(() => {});
    }, 2500);
    return () => window.clearInterval(id);
  }, [project.status, running, versions.length, refreshDetail]);

  useEffect(() => {
    if (!previewVersionId && project.currentVersionId) setPreviewVersionId(project.currentVersionId);
  }, [previewVersionId, project.currentVersionId]);

  // 对话区自动滚到底
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, running]);

  // 流式输出框自动滚到底
  useEffect(() => {
    const el = streamRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [run?.text]);

  const triggerHeal = useCallback(
    async (err: { message: string; stack?: string }) => {
      if (stateRef.current.run) return;
      setRunError(null);
      setNotice(null);
      setRun({ kind: 'heal', agent: 'healer', text: '', label: AGENT_LABELS.healer });
      const outcome: { versionId: string | null; error: string | null } = { versionId: null, error: null };
      try {
        await streamPost(`/api/projects/${project.id}/heal`, err, {
          onEvent: (ev: SSEEvent) => {
            if (ev.type === 'delta') {
              setRun((prev) => (prev ? { ...prev, text: (prev.text + ev.text).slice(-3200) } : prev));
            } else if (ev.type === 'version') {
              outcome.versionId = ev.version.id;
            } else if (ev.type === 'error') {
              outcome.error = ev.message;
            }
          },
        });
      } catch (e) {
        outcome.error = e instanceof Error ? e.message : '自动修复失败';
      }
      await refreshDetail().catch(() => {});
      setRun(null);
      if (outcome.versionId) {
        setPreviewVersionId(outcome.versionId);
        setNotice('检测到运行时错误，已自动修复并生成新版本');
        window.setTimeout(() => setNotice((cur) => (cur && cur.includes('自动修复') ? null : cur)), 7000);
      } else if (outcome.error) {
        setRunError(`自动修复未完成：${outcome.error}`);
      }
    },
    [project.id, refreshDetail],
  );

  // 监听预览 iframe 上报的运行时错误 → 自动修复
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      const data = e.data as { __atoms?: number; type?: string; payload?: { message?: string; stack?: string } } | null;
      if (!data || data.__atoms !== 1 || data.type !== 'runtime-error') return;
      const msg = String(data.payload?.message ?? '未知运行时错误');
      if (/ResizeObserver loop/i.test(msg)) return;
      const st = stateRef.current;
      const vid = st.previewVersionId;
      if (!vid || st.run) return;
      if (vid !== st.project.currentVersionId) return; // 只自动修复当前版本
      if (healingRef.current === vid) return; // 每个版本最多自动修复一次
      if (healTimerRef.current) window.clearTimeout(healTimerRef.current);
      healTimerRef.current = window.setTimeout(() => {
        const cur = stateRef.current;
        if (cur.run || cur.previewVersionId !== cur.project.currentVersionId || healingRef.current === vid) return;
        healingRef.current = vid;
        void triggerHeal({ message: msg, stack: data.payload?.stack });
      }, 700);
    }
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (healTimerRef.current) window.clearTimeout(healTimerRef.current);
    };
  }, [triggerHeal]);

  async function runEditFlow() {
    const text = input.trim();
    if (text.length < 2 || stateRef.current.run) return;
    setRunError(null);
    setNotice(null);
    setInput('');
    setRun({ kind: 'edit', agent: 'editor', text: '', label: AGENT_LABELS.editor });
    const outcome: { versionId: string | null; error: string | null } = { versionId: null, error: null };
    try {
      await streamPost(
        `/api/projects/${project.id}/messages`,
        { content: text },
        {
          onEvent: (ev: SSEEvent) => {
            if (ev.type === 'delta') {
              setRun((prev) => (prev ? { ...prev, text: (prev.text + ev.text).slice(-3200) } : prev));
            } else if (ev.type === 'version') {
              outcome.versionId = ev.version.id;
            } else if (ev.type === 'error') {
              outcome.error = ev.message;
            }
          },
        },
      );
    } catch (err) {
      outcome.error = err instanceof Error ? err.message : '修改失败';
    }
    await refreshDetail().catch(() => {});
    setRun(null);
    if (outcome.versionId) {
      setPreviewVersionId(outcome.versionId);
    } else {
      setRunError(outcome.error ?? '修改失败，请重试');
      setInput(text);
    }
  }

  async function handleRollback(versionId: string) {
    if (stateRef.current.run) return;
    try {
      const res = await fetch(`/api/projects/${project.id}/rollback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setRunError(data?.error ?? '恢复版本失败');
        return;
      }
      await refreshDetail().catch(() => {});
      setPreviewVersionId(versionId);
      setNotice(null);
    } catch {
      setRunError('恢复版本失败，请检查网络');
    }
  }

  async function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    try {
      const res = await fetch(`/api/projects/${project.id}`, { method: 'DELETE' });
      if (res.ok) router.push('/');
      else setRunError('删除失败，请重试');
    } catch {
      setRunError('删除失败，请检查网络');
    }
  }

  async function copyShare() {
    if (!shareUrl) return;
    const ok = await copyToClipboard(shareUrl);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  }

  const hasVersions = versions.length > 0;

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-bg">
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
        {running || project.status === 'generating' ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-warn/25 bg-warn/10 px-2.5 py-1 text-[11px] text-warn">
            <LoaderCircle className="size-3 animate-spin" />
            生成中
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-ok/20 bg-ok/10 px-2.5 py-1 text-[11px] text-ok">
            <Check className="size-3" />
            已保存
          </span>
        )}
        <span className="hidden md:inline-flex">
          <ModeBadge llm={llmMode} />
        </span>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,48%)_minmax(0,52%)] lg:grid-cols-[248px_360px_minmax(0,1fr)] lg:grid-rows-1">
        {/* Sidebar: version timeline */}
        <aside className="hidden min-h-0 flex-col border-r border-line bg-panel/35 lg:flex">
          <div className="border-b border-line px-4 py-4">
            <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-dim">当前项目</div>
            <div className="mt-1.5 truncate text-sm font-semibold">{project.title}</div>
            <div className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">{project.initialPrompt}</div>
          </div>
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2.5 py-3">
            <div className="flex items-center justify-between px-1.5 pb-2 text-[10px] font-medium uppercase tracking-[0.14em] text-dim">
              <span>版本时间线</span>
              <span>{versions.length}</span>
            </div>
            <div className="flex flex-col gap-1">
              {[...versions].reverse().map((v) => {
                const meta = KIND_META[v.kind];
                const Icon = meta.icon;
                const selected = previewVersionId === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setPreviewVersionId(v.id)}
                    className={cn(
                      'group w-full rounded-xl border px-2.5 py-2.5 text-left transition',
                      selected ? 'border-accent/40 bg-accent/10' : 'border-transparent hover:border-line hover:bg-panel-2',
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className={cn('grid size-6 shrink-0 place-items-center rounded-lg', meta.tone)}>
                        <Icon className="size-3.5" />
                      </span>
                      <span className="font-mono text-xs font-semibold text-ink">v{v.number}</span>
                      <span className="text-[11px] text-muted">{meta.label}</span>
                      {v.id === project.currentVersionId && (
                        <span className="ml-auto rounded bg-ok/15 px-1.5 py-px text-[10px] font-medium text-ok">当前</span>
                      )}
                    </div>
                    <div className="mt-1.5 line-clamp-2 pl-8 text-[11px] leading-relaxed text-muted">{v.summary}</div>
                    <div className="mt-1 flex items-center gap-2 pl-8 text-[10px] text-dim" suppressHydrationWarning>
                      <span>{timeAgo(v.createdAt)}</span>
                      <span className="font-mono">{formatDuration(v.durationMs)}</span>
                    </div>
                  </button>
                );
              })}
              {!hasVersions && <div className="px-2 py-6 text-center text-[11px] text-dim">暂无版本</div>}
            </div>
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
                <span className="text-dim">Nucleus · Demo</span>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1 text-dim transition hover:text-err"
                >
                  <Trash2 className="size-3.5" />
                  删除项目
                </button>
              </>
            )}
          </div>
        </aside>

        {/* Chat column */}
        <section className="flex min-h-0 flex-col border-line bg-bg lg:border-r">
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3.5 py-4">
            <div className="flex flex-col gap-3">
              {messages.length === 0 && !run && (
                <div className="rounded-2xl border border-dashed border-line-2 bg-panel/40 px-4 py-6 text-center text-xs leading-relaxed text-muted">
                  {project.status === 'error' ? '首次生成失败，请返回首页重试。' : '应用正在生成中，完成后对话记录会出现在这里…'}
                </div>
              )}
              {messages.map((m) => (
                <MessageItem
                  key={m.id}
                  m={m}
                  version={m.versionId ? versionsById[m.versionId] : undefined}
                  currentVersionId={project.currentVersionId}
                  onPreview={setPreviewVersionId}
                />
              ))}
              {run && (
                <div className="animate-fade-up rounded-2xl border border-accent/25 bg-panel p-3.5">
                  <div className="flex items-center gap-2 text-[13px]">
                    <LoaderCircle
                      className={cn('size-4 animate-spin', run.kind === 'heal' ? 'text-ok' : 'text-accent')}
                    />
                    <span className="font-medium">
                      {run.agent === 'healer' ? 'Healer' : 'Alex'} · {run.label}
                    </span>
                    <span className="ml-auto font-mono text-[11px] text-dim">{(elapsed / 1000).toFixed(1)}s</span>
                  </div>
                  <pre
                    ref={streamRef}
                    className="scroll-thin mt-2.5 max-h-36 overflow-y-auto whitespace-pre-wrap break-all rounded-xl bg-bg/80 p-2.5 font-mono text-[11px] leading-relaxed text-muted"
                  >
                    {run.text || '思考中…'}
                  </pre>
                </div>
              )}
              {runError && (
                <div className="animate-fade-up flex items-start gap-2 rounded-xl border border-err/30 bg-err/10 px-3 py-2.5 text-xs text-err">
                  <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                  <span className="flex-1 leading-relaxed">{runError}</span>
                  <button
                    type="button"
                    aria-label="关闭"
                    onClick={() => setRunError(null)}
                    className="text-err/70 hover:text-err"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
          </div>

          {/* Composer */}
          <div className="flex-none border-t border-line bg-panel/50 p-3">
            {!running && hasVersions && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {QUICK_EDITS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => {
                      setInput(q);
                      composerRef.current?.focus();
                    }}
                    className="rounded-full border border-line bg-panel px-2.5 py-1 text-[11px] text-muted transition hover:border-accent/40 hover:text-ink"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
            <div className="rounded-xl border border-line bg-panel transition-colors focus-within:border-accent/60">
              <textarea
                ref={composerRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void runEditFlow();
                  }
                }}
                rows={2}
                disabled={running || !hasVersions}
                placeholder={hasVersions ? '继续描述修改，例如：把主题换成暗色并加上搜索…' : '应用生成完成后，可以在这里继续迭代…'}
                className="w-full resize-none bg-transparent px-3 py-2.5 text-[13px] leading-relaxed text-ink outline-none placeholder:text-dim disabled:opacity-55"
              />
              <div className="flex items-center justify-between px-2 pb-2">
                <span className="pl-1 text-[10px] text-dim">Enter 发送 · Shift+Enter 换行</span>
                <button
                  type="button"
                  onClick={() => void runEditFlow()}
                  disabled={running || !hasVersions || input.trim().length < 2}
                  className="btn-gradient inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition disabled:opacity-35"
                >
                  {running ? '生成中…' : '发送'}
                  {running ? <LoaderCircle className="size-3.5 animate-spin" /> : <ArrowUp className="size-3.5" />}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Preview column */}
        <section className="flex min-h-0 flex-col bg-[#08080c]">
          <div className="flex h-12 flex-none items-center gap-2 border-b border-line bg-panel/60 px-2.5 sm:px-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="rounded-md border border-line-2 bg-panel-2 px-1.5 py-0.5 font-mono text-[11px] text-ink">
                v{previewVersion?.number ?? '–'}
              </span>
              {isPreviewingCurrent ? (
                <span className="hidden items-center gap-1.5 text-xs text-ok sm:inline-flex">
                  <span className="size-1.5 rounded-full bg-ok" />
                  当前版本
                </span>
              ) : (
                <span className="hidden items-center gap-1.5 text-xs text-warn sm:inline-flex">
                  <History className="size-3" />
                  历史版本
                </span>
              )}
              <select
                aria-label="切换版本"
                value={previewVersionId ?? ''}
                onChange={(e) => setPreviewVersionId(e.target.value || null)}
                className="max-w-[110px] rounded-md border border-line-2 bg-panel-2 px-1.5 py-1 text-[11px] text-muted outline-none lg:hidden"
              >
                {[...versions].reverse().map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.number} · {KIND_META[v.kind].label}
                  </option>
                ))}
              </select>
              {!isPreviewingCurrent && previewVersionId && (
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
                className={cn('rounded-md p-1.5 transition', device === 'desktop' ? 'bg-panel-3 text-ink' : 'text-dim hover:text-muted')}
              >
                <Monitor className="size-4" />
              </button>
              <button
                type="button"
                title="手机视图"
                aria-label="手机视图"
                onClick={() => setDevice('mobile')}
                className={cn('rounded-md p-1.5 transition', device === 'mobile' ? 'bg-panel-3 text-ink' : 'text-dim hover:text-muted')}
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
                    <div className="animate-fade-up absolute right-0 top-[calc(100%+8px)] z-40 w-[min(86vw,340px)] rounded-xl border border-line-2 bg-panel-2 p-3.5 shadow-2xl">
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
                        任何拿到链接的人都能直接打开并使用这个应用（无需登录，始终指向当前版本）。
                      </p>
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
                          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-accent px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:brightness-110"
                        >
                          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                          {copied ? '已复制' : '复制'}
                        </button>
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

          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3 lg:p-4">
            <div className="pointer-events-none absolute inset-0 bg-dots opacity-25" />

            {notice && (
              <div className="animate-fade-up absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-ok/35 bg-panel/95 px-3.5 py-1.5 text-xs text-ok shadow-xl backdrop-blur">
                <Wrench className="size-3.5" />
                {notice}
              </div>
            )}
            {running && (
              <div className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border border-accent/30 bg-panel/95 px-3.5 py-1.5 text-xs text-accent shadow-xl backdrop-blur">
                <LoaderCircle className="size-3.5 animate-spin" />
                {run?.kind === 'heal' ? '检测到运行时错误，Agent 正在自动修复' : `Agent 正在生成 v${versions.length + 1}`}
                <span className="font-mono text-dim">{(elapsed / 1000).toFixed(1)}s</span>
              </div>
            )}

            {iframeUrl ? (
              device === 'desktop' ? (
                <div className="relative h-full w-full overflow-hidden rounded-xl border border-line-2 bg-white shadow-[0_24px_60px_-30px_rgba(0,0,0,.85)]">
                  <iframe
                    key={iframeUrl}
                    src={iframeUrl}
                    title="应用预览"
                    className="h-full w-full border-0 bg-white"
                    sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
                    referrerPolicy="no-referrer"
                  />
                  {running && <div className="pointer-events-none absolute inset-0 bg-bg/30" />}
                </div>
              ) : (
                <div className="relative h-full max-h-[780px] w-[min(100%,390px)] overflow-hidden rounded-[30px] border-[6px] border-[#1b1b25] bg-white shadow-[0_24px_60px_-30px_rgba(0,0,0,.85)]">
                  <iframe
                    key={iframeUrl}
                    src={iframeUrl}
                    title="应用预览"
                    className="h-full w-full border-0 bg-white"
                    sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
                    referrerPolicy="no-referrer"
                  />
                  {running && <div className="pointer-events-none absolute inset-0 bg-bg/30" />}
                </div>
              )
            ) : (
              <div className="relative flex flex-col items-center gap-2.5 px-6 text-center text-sm text-muted">
                {project.status === 'error' ? (
                  <>
                    <CircleAlert className="size-6 text-err" />
                    <span>首次生成失败，没有可预览的版本</span>
                    <Link
                      href="/"
                      className="rounded-lg border border-line-2 bg-panel-2 px-3 py-1.5 text-xs text-ink transition hover:bg-panel-3"
                    >
                      返回首页重新尝试
                    </Link>
                  </>
                ) : (
                  <>
                    <LoaderCircle className="size-5 animate-spin text-accent" />
                    <span>应用生成中，完成后会自动出现在这里…</span>
                  </>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      {codeOpen && previewVersion && (
        <CodeModal version={previewVersion} onClose={() => setCodeOpen(false)} />
      )}
    </div>
  );
}

// ─── 对话消息 ─────────────────────────────────────────────────────────────────

function MessageItem({
  m,
  version,
  currentVersionId,
  onPreview,
}: {
  m: MessageDTO;
  version?: VersionMetaDTO;
  currentVersionId: string | null;
  onPreview: (versionId: string) => void;
}) {
  if (m.role === 'user' && (m.kind === 'prompt' || m.kind === 'edit')) {
    return (
      <div className="animate-fade-up flex justify-end">
        <div className="max-w-[88%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-accent/25 bg-accent/15 px-3.5 py-2.5 text-[13px] leading-relaxed text-ink">
          {m.content}
        </div>
      </div>
    );
  }

  if (m.role === 'user' && m.kind === 'heal') {
    return (
      <div className="animate-fade-up flex justify-center">
        <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-warn/25 bg-warn/10 px-3 py-1 text-[11px] text-warn">
          <AlertTriangle className="size-3 shrink-0" />
          <span className="truncate">{m.content}</span>
        </div>
      </div>
    );
  }

  if (m.role === 'assistant' && m.kind === 'plan') {
    let plan: Plan | null = null;
    try {
      plan = JSON.parse(m.content) as Plan;
    } catch {
      plan = null;
    }
    if (!plan) return null;
    return (
      <div className="animate-fade-up rounded-2xl border border-line bg-panel p-3.5">
        <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-dim">
          <Sparkles className="size-3.5 text-accent" />
          Emma · 产品方案
        </div>
        <div className="mt-2 text-sm font-semibold">{plan.title}</div>
        {plan.summary && <div className="mt-0.5 text-xs leading-relaxed text-muted">{plan.summary}</div>}
        {plan.features.length > 0 && (
          <ul className="mt-2.5 flex flex-col gap-1">
            {plan.features.map((f) => (
              <li key={f} className="flex items-start gap-1.5 text-xs text-muted">
                <Check className="mt-0.5 size-3 shrink-0 text-ok" />
                {f}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (m.role === 'assistant' && m.kind === 'result') {
    return (
      <div className="animate-fade-up rounded-2xl border border-line bg-panel p-3.5">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-ok/15 text-ok">
            <Check className="size-3" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium leading-snug text-ink">{m.content}</div>
            {version && (
              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-dim">
                <span className="font-mono">{formatDuration(version.durationMs)}</span>
                <span className="font-mono">{formatTokens(version.promptTokens + version.completionTokens)} tokens</span>
                <span className="max-w-[140px] truncate font-mono" title={version.model}>
                  {(version.model || 'mock').split('/').pop()}
                </span>
                {version.id === currentVersionId && (
                  <span className="rounded bg-accent/15 px-1.5 py-px font-medium text-accent">当前</span>
                )}
              </div>
            )}
          </div>
          {m.versionId && (
            <button
              type="button"
              onClick={() => onPreview(m.versionId as string)}
              className="shrink-0 rounded-lg border border-line-2 bg-panel-2 px-2 py-1 text-[11px] text-muted transition hover:border-accent/40 hover:text-ink"
            >
              预览
            </button>
          )}
        </div>
      </div>
    );
  }

  return null;
}

// ─── 源码弹窗 ─────────────────────────────────────────────────────────────────

function CodeModal({ version, onClose }: { version: VersionMetaDTO; onClose: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`/api/versions/${version.id}/raw?bridge=0`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error('加载失败'))))
      .then((text) => {
        if (alive) setCode(text);
      })
      .catch(() => {
        if (alive) setCode('// 源码加载失败，请关闭后重试');
      });
    return () => {
      alive = false;
    };
  }, [version.id]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function download() {
    if (!code) return;
    const blob = new Blob([code], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nucleus-v${version.number}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const lines = code ? code.split('\n').length : 0;
  const bytes = code ? new Blob([code]).size : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line-2 bg-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex h-12 flex-none items-center gap-2.5 border-b border-line px-4">
          <Code2 className="size-4 text-accent" />
          <span className="text-sm font-semibold">v{version.number} 源码</span>
          <span className="text-[11px] text-dim">
            {lines > 0 ? `${lines} 行 · ${(bytes / 1024).toFixed(1)} KB · 单文件 HTML` : '加载中…'}
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              disabled={!code}
              onClick={async () => {
                if (!code) return;
                const ok = await copyToClipboard(code);
                if (ok) {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line-2 bg-panel-2 px-2.5 py-1.5 text-xs text-muted transition hover:text-ink disabled:opacity-40"
            >
              {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
              {copied ? '已复制' : '复制'}
            </button>
            <button
              type="button"
              disabled={!code}
              onClick={download}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line-2 bg-panel-2 px-2.5 py-1.5 text-xs text-muted transition hover:text-ink disabled:opacity-40"
            >
              <Download className="size-3.5" />
              下载 HTML
            </button>
            <button
              type="button"
              aria-label="关闭"
              onClick={onClose}
              className="ml-1 grid size-8 place-items-center rounded-lg text-dim transition hover:bg-panel-2 hover:text-ink"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
        <pre className="scroll-thin min-h-0 flex-1 overflow-auto whitespace-pre p-4 font-mono text-[12px] leading-relaxed text-muted">
          {code ?? '加载中…'}
        </pre>
      </div>
    </div>
  );
}
