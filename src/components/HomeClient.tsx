'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowRight,
  Check,
  CircleAlert,
  Layers,
  ListTodo,
  LoaderCircle,
  Sparkles,
  Square,
  Timer,
  UserRound,
  Vote,
  Wallet,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { AgentId, Plan, ProjectDTO, SSEEvent, TriageResult } from '@/lib/types';
import { AGENT_NAMES } from '@/lib/types';
import { streamPost } from '@/lib/client/sse';
import { versionRawUrl } from '@/lib/client/preview';
import { cn, timeAgo } from '@/lib/client-utils';
import { Logo, ModeBadge } from '@/components/Brand';

interface LlmInfo {
  mode: 'mock' | 'live';
  model: string;
}

const EXAMPLES: { icon: LucideIcon; label: string; prompt: string }[] = [
  { icon: ListTodo, label: '待办清单', prompt: '做一个极简待办清单，支持分类、状态筛选和进度统计' },
  { icon: Wallet, label: '记账本', prompt: '做一个极简记账本，记录每天的收支并按分类统计本月支出' },
  { icon: Timer, label: '番茄钟', prompt: '做一个番茄钟专注计时器，25 分钟专注加 5 分钟休息，记录今天完成了几个番茄' },
  { icon: Vote, label: '投票器', prompt: '做一个团队投票器，可以添加选项并实时查看每个选项的得票进度条' },
  { icon: UserRound, label: '个人主页', prompt: '做一个简约的个人作品集主页，展示个人简介、技能标签和 3 个项目卡片' },
];

interface ActiveState {
  stages: { agent: AgentId; label: string; status: 'run' | 'done' }[];
  triage: TriageResult | null;
  plan: Plan | null;
  text: string;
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
  const [active, setActive] = useState<ActiveState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [mine, setMine] = useState<ProjectDTO[]>([]);
  const [seeds, setSeeds] = useState<ProjectDTO[]>([]);
  const [loading, setLoading] = useState(true);

  const abortRef = useRef<AbortController | null>(null);
  const startedAtRef = useRef(0);
  const streamRef = useRef<HTMLPreElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/projects', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data: { mine?: ProjectDTO[]; seeds?: ProjectDTO[] }) => {
        if (!alive) return;
        setMine(data.mine ?? []);
        setSeeds(data.seeds ?? []);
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
    const el = streamRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [active?.text]);

  async function submit(raw?: string) {
    const text = (raw ?? prompt).trim();
    if (creating) return;
    if (text.length < 2) {
      setError('先写下你想做的应用吧（至少 2 个字）');
      textareaRef.current?.focus();
      return;
    }
    setError(null);
    setCreating(true);
    setActive(null);
    setElapsed(0);
    startedAtRef.current = Date.now();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const idemKey = crypto.randomUUID();

    let failedMessage: string | null = null;
    let navigated = false;
    const go = (pid: string) => {
      if (navigated) return;
      navigated = true;
      router.push(`/project/${pid}`);
    };

    try {
      const res = await streamPost(
        '/api/projects',
        { prompt: text, mode },
        {
          signal: ctrl.signal,
          headers: { 'Idempotency-Key': idemKey },
          onEvent: (ev: SSEEvent) => {
            if (ev.type === 'project') {
              // 记录 project id 供后续事件使用
              pidRef.current = ev.project.id;
            } else if (ev.type === 'stage') {
              setActive((prev) => {
                const base: ActiveState = prev ?? { stages: [], triage: null, plan: null, text: '' };
                const others = base.stages.filter((s) => s.agent !== ev.agent);
                return { ...base, stages: [...others, { agent: ev.agent, label: ev.label, status: ev.status === 'done' ? 'done' : 'run' }] };
              });
            } else if (ev.type === 'triage') {
              setActive((prev) => {
                const base: ActiveState = prev ?? { stages: [], triage: null, plan: null, text: '' };
                return { ...base, triage: { complexity: ev.complexity, roles: ev.roles, skipped: ev.skipped, summary: ev.summary } };
              });
            } else if (ev.type === 'plan_draft') {
              setActive((prev) => (prev ? { ...prev, plan: ev.plan } : { stages: [], triage: null, plan: ev.plan, text: '' }));
            } else if (ev.type === 'delta') {
              setActive((prev) => (prev ? { ...prev, text: (prev.text + ev.text).slice(-2600) } : prev));
            } else if (ev.type === 'probe_request') {
              if (pidRef.current) go(pidRef.current);
            } else if (ev.type === 'error') {
              failedMessage = ev.message;
            } else if (ev.type === 'done') {
              if (ev.status === 'awaiting_approval' || ev.status === 'verifying' || ev.status === 'ready') {
                go(ev.projectId);
              } else {
                setCreating(false);
                setError(failedMessage ?? '生成失败，请重试');
              }
            }
          },
        },
      );
      const json = res.json as { projectId?: string } | undefined;
      if (json?.projectId) go(json.projectId);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setError('已取消生成');
      } else {
        setError(err instanceof Error ? err.message : '生成失败，请重试');
      }
      setCreating(false);
    }
  }

  const pidRef = useRef<string | null>(null);

  function stop() {
    abortRef.current?.abort();
  }

  return (
    <div className="relative min-h-screen overflow-x-hidden">
      <div className="pointer-events-none absolute inset-0 bg-hero-glow" />
      <div className="pointer-events-none absolute inset-0 bg-dots opacity-40 [mask-image:linear-gradient(to_bottom,black,transparent_55%)]" />

      <header className="relative z-10 mx-auto flex max-w-5xl items-center justify-between px-5 py-5">
        <Link href="/" className="transition-opacity hover:opacity-90">
          <Logo />
        </Link>
        <div className="flex items-center gap-3">
          <Link href="/admin" className="text-xs text-dim transition hover:text-muted">
            线上运维台
          </Link>
          <ModeBadge llm={llmMode} />
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-5xl px-5 pb-24">
        {/* Hero */}
        <section className="mx-auto max-w-3xl pb-8 pt-8 text-center sm:pt-14">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-line bg-panel/70 px-3 py-1 text-xs text-muted backdrop-blur">
            <span className="size-1.5 rounded-full bg-ok" />
            多 Agent 协作 · 分诊 → 计划审批 → 构建 → 自检 / 自愈
          </div>
          <h1 className="text-balance text-4xl font-semibold leading-[1.12] tracking-tight sm:text-5xl">
            把一句话，
            <br className="sm:hidden" />
            <span className="text-gradient">变成真正能用的网页应用</span>
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-pretty text-[15px] leading-relaxed text-muted">
            Mike 分诊组队，Emma / Bob 出方案，你确认后 Alex 构建并自检；运行时错误自动修复。每一步可见、可回退、可度量。
          </p>
        </section>

        {/* Composer */}
        <section className="mx-auto max-w-3xl">
          <div className="rounded-2xl border border-line bg-panel/85 p-2 shadow-[0_24px_70px_-36px_rgba(139,108,255,.55)] backdrop-blur">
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
              placeholder="描述你想做的应用，例如：一个支持分类和搜索的极简待办清单…"
              className="w-full resize-none bg-transparent px-3 py-2.5 text-[15px] leading-relaxed text-ink outline-none placeholder:text-dim disabled:opacity-60"
            />
            <div className="flex items-center justify-between gap-2 px-1.5 pb-1">
              <div className="flex items-center gap-1 rounded-lg border border-line bg-bg/60 p-0.5 text-xs">
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => setMode('review')}
                  className={cn('rounded-md px-2.5 py-1 transition', mode === 'review' ? 'bg-panel-3 text-ink' : 'text-dim hover:text-muted')}
                  title="先产出可编辑计划，确认后再构建"
                >
                  计划确认
                </button>
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => setMode('fast')}
                  className={cn('inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition', mode === 'fast' ? 'bg-panel-3 text-ink' : 'text-dim hover:text-muted')}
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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-line-2 bg-panel-2 px-4 py-2 text-sm font-medium text-muted transition hover:border-err/40 hover:text-err"
                >
                  <Square className="size-3.5 fill-current" />
                  停止生成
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

          {/* Example chips */}
          <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
            <span className="text-xs text-dim">试试：</span>
            {EXAMPLES.map((ex) => {
              const Icon = ex.icon;
              return (
                <button
                  key={ex.label}
                  type="button"
                  disabled={creating}
                  onClick={() => {
                    setPrompt(ex.prompt);
                    setError(null);
                    textareaRef.current?.focus();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel/70 px-3 py-1.5 text-xs text-muted transition hover:border-accent/40 hover:bg-accent/10 hover:text-ink disabled:opacity-50"
                >
                  <Icon className="size-3.5 text-accent" />
                  {ex.label}
                </button>
              );
            })}
          </div>

          {/* Active generation panel */}
          {creating && (
            <div className="animate-fade-up mt-5 rounded-2xl border border-line bg-panel p-4">
              <div className="flex items-center gap-2">
                <LoaderCircle className="size-4 animate-spin text-accent" />
                <span className="text-sm font-medium text-ink">{active?.plan?.title || '正在分诊与规划…'}</span>
                <span className="ml-auto font-mono text-xs text-dim">{(elapsed / 1000).toFixed(1)}s</span>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {(active?.stages.length ? active.stages : []).map((s) => (
                  <span
                    key={`${s.agent}-${s.label}`}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors',
                      s.status === 'done' ? 'border-ok/30 bg-ok/10 text-ok' : 'border-accent/35 bg-accent/10 text-accent',
                    )}
                  >
                    {s.status === 'done' ? <Check className="size-3" /> : <LoaderCircle className="size-3 animate-spin" />}
                    {AGENT_NAMES[s.agent]} · {s.label}
                  </span>
                ))}
              </div>

              {active?.triage && (
                <div className="mt-3 rounded-xl border border-line bg-panel-2 p-3 text-xs text-muted">
                  <span className="text-ink">Mike 分诊：</span>
                  {active.triage.summary}
                  <span className="ml-2 text-dim">（{active.triage.complexity} · {active.triage.roles.map((r) => AGENT_NAMES[r.id]).join(' / ')}）</span>
                </div>
              )}

              {active?.plan && (
                <div className="mt-3 rounded-xl border border-line bg-panel-2 p-3">
                  <div className="text-sm font-medium text-ink">{active.plan.title}</div>
                  <div className="mt-0.5 text-xs leading-relaxed text-muted">{active.plan.summary}</div>
                  {active.plan.features.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {active.plan.features.map((f) => (
                        <span key={f} className="rounded-md bg-bg/70 px-2 py-0.5 text-[11px] text-muted">
                          {f}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {active?.text && (
                <pre
                  ref={streamRef}
                  className="scroll-thin mt-3 max-h-40 overflow-y-auto whitespace-pre-wrap break-all rounded-xl bg-bg/80 p-3 font-mono text-[11px] leading-relaxed text-muted"
                >
                  {active.text}
                </pre>
              )}
              <div className="mt-3 text-[11px] text-dim">
                {active?.plan ? 'Alex 正在构建（通常 30–90 秒）…' : 'Mike / Emma 正在分析与规划…'} 可随时停止
              </div>
            </div>
          )}

          {error && (
            <div className="animate-fade-up mt-4 flex items-start gap-2.5 rounded-xl border border-err/30 bg-err/10 px-3.5 py-3 text-sm text-err">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <span className="flex-1 leading-relaxed">{error}</span>
              <button type="button" onClick={() => setError(null)} className="text-xs text-err/70 hover:text-err">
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
                <ProjectCard key={p.id} project={p} />
              ))}
            </div>
          )}
        </section>
      </main>

      <footer className="relative z-10 border-t border-line/70 py-6 text-center text-xs text-dim">
        Nucleus v1.0 · 受约束的多 Agent · 计划审批 · 运行自检 · 可观测闭环
      </footer>
    </div>
  );
}

function ProjectCard({ project, badge }: { project: ProjectDTO; badge?: string }) {
  const status = STATUS_BADGE[project.status];
  return (
    <Link
      href={`/project/${project.id}`}
      className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-panel transition-all duration-200 hover:-translate-y-0.5 hover:border-line-2 hover:bg-panel-2 hover:shadow-[0_16px_40px_-24px_rgba(139,108,255,.5)]"
    >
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
          <span className="absolute left-2.5 top-2.5 rounded-full border border-white/20 bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur">
            {badge}
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3.5">
        <div className="flex items-center gap-2">
          <h3 className="truncate text-sm font-semibold text-ink">{project.title}</h3>
          {status && <span className={cn('ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px]', status.cls)}>{status.label}</span>}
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
  );
}
