'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { Check, ChevronLeft, Copy, LoaderCircle, Play } from 'lucide-react';
import type {
  DebugAgentKey,
  DebugAnalysis,
  DebugContext,
  DebugContextInput,
  DebugMetaResponse,
  DebugRunResponse,
  TraceSpan,
} from '@/lib/debug/types';
import { cn } from '@/lib/client-utils';
import { LogoMark } from '@/components/Brand';
import DebugTracePanel from '@/components/DebugTracePanel';

const TOKEN_KEY = 'nucleus_admin_token';
const AGENT_KEYS: DebugAgentKey[] = ['mike', 'emma', 'bob', 'alex', 'editor', 'healer'];
const INPUT_CLASS =
  'w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-xs text-ink outline-none placeholder:text-dim focus:border-accent/60';

interface ApiErrorShape {
  error?: { code?: string; message?: string };
}

function ms(n: number): string {
  if (!n) return '–';
  return n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${n}ms`;
}

function errMessage(data: unknown, fallback: string): string {
  const e = (data as ApiErrorShape | null)?.error;
  if (!e?.message) return fallback;
  return e.code ? `${e.message}（${e.code}）` : e.message;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * 调试工具台（/debug）
 * 面向产研的上下文调试：按角色预览「将发给模型的 system / user 上下文」→ 可覆盖后真实试跑一次
 * → 查看原始输出、解析结果与契约校验，方便迭代 prompt 与上下文拼装。
 */
export default function DebugClient() {
  const [token, setToken] = useState('');
  const [meta, setMeta] = useState<DebugMetaResponse | null>(null);
  const [view, setView] = useState<'playground' | 'trace'>('playground');
  const [traceId, setTraceId] = useState('');
  const [replaySource, setReplaySource] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(false);

  const [agent, setAgent] = useState<DebugAgentKey>('alex');
  const [prompt, setPrompt] = useState('');
  const [planText, setPlanText] = useState('');
  const [htmlText, setHtmlText] = useState('');
  const [instruction, setInstruction] = useState('');
  const [errorText, setErrorText] = useState('');
  const [maxOut, setMaxOut] = useState('');
  const [evalSel, setEvalSel] = useState('');

  const [overrideSystemOn, setOverrideSystemOn] = useState(false);
  const [overrideUserOn, setOverrideUserOn] = useState(false);
  const [overrideSystem, setOverrideSystem] = useState('');
  const [overrideUser, setOverrideUser] = useState('');

  const [ctx, setCtx] = useState<DebugContext | null>(null);
  const [ctxError, setCtxError] = useState<string | null>(null);
  const [ctxLoading, setCtxLoading] = useState(false);

  const [result, setResult] = useState<DebugRunResponse | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [runKey, setRunKey] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const copyTimer = useRef<number | null>(null);
  const ctxSeq = useRef(0);

  const current = useMemo(() => meta?.agents.find((a) => a.key === agent) ?? null, [meta, agent]);
  const usesPrompt = agent !== 'editor' && agent !== 'healer';

  const planError = useMemo(() => {
    if (!current?.needs.includes('plan')) return null;
    try {
      JSON.parse(planText || '{}');
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : 'JSON 解析失败';
    }
  }, [current, planText]);

  const fingerprint = useMemo(
    () =>
      JSON.stringify({
        agent,
        prompt,
        planText,
        htmlText,
        instruction,
        errorText,
        maxOut,
        overrideSystemOn,
        overrideUserOn,
        overrideSystem,
        overrideUser,
      }),
    [
      agent,
      prompt,
      planText,
      htmlText,
      instruction,
      errorText,
      maxOut,
      overrideSystemOn,
      overrideUserOn,
      overrideSystem,
      overrideUser,
    ],
  );

  const copy = useCallback(async (key: string, text: string) => {
    const ok = await copyToClipboard(text);
    if (!ok) return;
    setCopied(key);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(null), 1600);
  }, []);

  useEffect(
    () => () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const loadMeta = useCallback(async (tk: string) => {
    const t = tk.trim();
    if (!t) return;
    setLoadingMeta(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/debug/meta', { headers: { 'x-admin-token': t }, cache: 'no-store' });
      const data = (await res.json().catch(() => null)) as (DebugMetaResponse & ApiErrorShape) | null;
      if (!res.ok || !data || !Array.isArray(data.agents)) {
        setAuthError(errMessage(data, `加载失败（${res.status}）`));
        setMeta(null);
        return;
      }
      setMeta(data);
      try {
        sessionStorage.setItem(TOKEN_KEY, t);
      } catch {
        /* ignore */
      }
      setPrompt((prev) => prev || data.samples.prompt);
      setPlanText((prev) => prev || data.samples.plan);
      setHtmlText((prev) => prev || data.samples.html);
      setInstruction((prev) => prev || data.samples.instruction);
      setErrorText((prev) => prev || data.samples.error);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : '加载失败');
    } finally {
      setLoadingMeta(false);
    }
  }, []);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const traceParam = params.get('trace');
      if (traceParam !== null) {
        setView('trace');
        setTraceId(traceParam.trim());
      }
      const fromUrl = params.get('agent');
      if (fromUrl && (AGENT_KEYS as string[]).includes(fromUrl)) setAgent(fromUrl as DebugAgentKey);
      const saved = sessionStorage.getItem(TOKEN_KEY);
      if (saved) {
        setToken(saved);
        void loadMeta(saved);
      }
    } catch {
      /* ignore */
    }
  }, [loadMeta]);

  const buildInputBody = useCallback((): { ok: true; body: Record<string, unknown> } | { ok: false; error: string } => {
    const body: Record<string, unknown> = {
      agent,
      prompt,
      currentHtml: htmlText,
      instruction,
      errorMessage: errorText,
    };
    if (agent === 'bob' || agent === 'alex') {
      try {
        body.plan = JSON.parse(planText || '{}');
      } catch (e) {
        return { ok: false, error: `产品计划（JSON）解析失败：${e instanceof Error ? e.message : String(e)}` };
      }
    }
    return { ok: true, body };
  }, [agent, prompt, htmlText, instruction, errorText, planText]);

  // 上下文预览：输入变化后防抖装配（不调用模型）
  useEffect(() => {
    if (!meta) return;
    const seq = ++ctxSeq.current;
    const timer = window.setTimeout(() => {
      const built = buildInputBody();
      if (!built.ok) {
        if (seq === ctxSeq.current) {
          setCtxError(built.error);
          setCtx(null);
        }
        return;
      }
      setCtxLoading(true);
      setCtxError(null);
      fetch('/api/debug/context', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-token': token.trim() },
        body: JSON.stringify(built.body),
        cache: 'no-store',
      })
        .then(async (res) => {
          const data = (await res.json().catch(() => null)) as ({ context?: DebugContext } & ApiErrorShape) | null;
          if (seq !== ctxSeq.current) return;
          if (!res.ok || !data?.context) {
            setCtxError(errMessage(data, `上下文装配失败（${res.status}）`));
            setCtx(null);
            return;
          }
          setCtx(data.context);
        })
        .catch((err: unknown) => {
          if (seq !== ctxSeq.current) return;
          setCtxError(err instanceof Error ? err.message : '上下文装配失败');
          setCtx(null);
        })
        .finally(() => {
          if (seq === ctxSeq.current) setCtxLoading(false);
        });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [meta, token, buildInputBody]);

  const selectAgent = useCallback((key: DebugAgentKey) => {
    setAgent(key);
    setReplaySource(null);
    setResult(null);
    setRunError(null);
    setRunKey(null);
    setOverrideSystemOn(false);
    setOverrideUserOn(false);
    setOverrideSystem('');
    setOverrideUser('');
    try {
      window.history.replaceState(null, '', `/debug?agent=${key}`);
    } catch {
      /* ignore */
    }
  }, []);

  const switchView = useCallback(
    (next: 'playground' | 'trace') => {
      setView(next);
      try {
        window.history.replaceState(
          null,
          '',
          next === 'trace'
            ? `/debug${traceId ? `?trace=${encodeURIComponent(traceId)}` : '?trace='}`
            : `/debug?agent=${agent}`,
        );
      } catch {
        /* ignore */
      }
    },
    [agent, traceId],
  );

  const handleTraceChange = useCallback((id: string) => {
    const next = id.trim();
    setTraceId(next);
    try {
      window.history.replaceState(null, '', `/debug?trace=${encodeURIComponent(next)}`);
    } catch {
      /* ignore */
    }
  }, []);

  const applyReplay = useCallback((input: DebugContextInput, span: TraceSpan, traceRunId: string) => {
    setAgent(input.agent);
    setPrompt(input.prompt ?? '');
    setPlanText(input.plan ? JSON.stringify(input.plan, null, 2) : '');
    setHtmlText(input.currentHtml ?? '');
    setInstruction(input.instruction ?? '');
    setErrorText(input.errorMessage ?? '');
    setMaxOut('');
    setEvalSel('');
    setOverrideSystemOn(false);
    setOverrideUserOn(false);
    setOverrideSystem('');
    setOverrideUser('');
    setResult(null);
    setRunError(null);
    setRunKey(null);
    setReplaySource(`${traceRunId.slice(0, 8)} · ${span.kind}`);
    setView('playground');
    try {
      window.history.replaceState(null, '', `/debug?agent=${input.agent}`);
    } catch {
      /* ignore */
    }
  }, []);

  const pickEval = useCallback(
    (id: string) => {
      setEvalSel(id);
      const found = meta?.evalPrompts.find((p) => p.id === id);
      if (found) setPrompt(found.prompt);
    },
    [meta],
  );

  const fillFromContext = useCallback(() => {
    if (!ctx) return;
    setOverrideSystem(ctx.system);
    setOverrideUser(ctx.user);
    setOverrideSystemOn(true);
    setOverrideUserOn(true);
  }, [ctx]);

  const runOnce = useCallback(async () => {
    if (!meta || running) return;
    const built = buildInputBody();
    if (!built.ok) {
      setRunError(built.error);
      return;
    }
    const body: Record<string, unknown> = { ...built.body };
    if (overrideSystemOn && overrideSystem.trim()) body.systemOverride = overrideSystem;
    if (overrideUserOn && overrideUser.trim()) body.userOverride = overrideUser;
    const n = Number(maxOut);
    if (Number.isFinite(n) && n > 0) body.maxOutputTokens = Math.floor(n);

    setRunning(true);
    setRunError(null);
    try {
      const res = await fetch('/api/debug/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-token': token.trim() },
        body: JSON.stringify(body),
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => null)) as (DebugRunResponse & ApiErrorShape) | null;
      if (!res.ok || !data || typeof data.text !== 'string') {
        setRunError(errMessage(data, `试跑失败（${res.status}）`));
        setResult(null);
        return;
      }
      setResult(data);
      setRunKey(fingerprint);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : '试跑失败');
      setResult(null);
    } finally {
      setRunning(false);
    }
  }, [
    meta,
    running,
    buildInputBody,
    overrideSystemOn,
    overrideSystem,
    overrideUserOn,
    overrideUser,
    maxOut,
    token,
    fingerprint,
  ]);

  const requestJson = useMemo(() => {
    if (!ctx || !current) return '';
    const maxTokens = Number(maxOut) > 0 ? Math.floor(Number(maxOut)) : ctx.maxOutputTokens;
    return JSON.stringify(
      {
        model: current.model,
        modelRole: ctx.modelRole,
        purpose: ctx.purpose,
        promptVersion: ctx.promptVersion,
        max_tokens: maxTokens,
        messages: ctx.messages,
      },
      null,
      2,
    );
  }, [ctx, current, maxOut]);

  return (
    <div className="min-h-screen bg-bg">
      <header className="flex h-12 items-center gap-2.5 border-b border-line bg-panel/70 px-4">
        <Link
          href="/"
          className="inline-flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-1 text-xs text-muted transition hover:bg-panel-2 hover:text-ink"
        >
          <ChevronLeft className="size-4" />
          <span className="hidden sm:inline">首页</span>
        </Link>
        <LogoMark className="size-6 shrink-0 rounded-lg" />
        <h1 className="shrink-0 whitespace-nowrap text-sm font-semibold">调试工具台</h1>
        <span className="hidden shrink-0 rounded-md border border-line-2 bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-dim md:inline">
          DEBUG · CONTEXT
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <span className="hidden text-[11px] text-dim lg:inline">不写 runs · 不计配额</span>
          <Link
            href="/admin"
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs text-muted transition hover:bg-panel-2 hover:text-ink"
          >
            线上运维台 →
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-5">
        {!meta && (
          <section className="mx-auto mt-10 max-w-md rounded-2xl border border-line bg-panel p-5">
            <h2 className="text-sm font-semibold">进入调试工具台</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              与线上运维台共用 <code className="font-mono text-dim">ADMIN_TOKEN</code>
              ：填入后本会话内有效；服务端用它保护上下文预览与试跑接口。
            </p>
            <form
              className="mt-4 flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void loadMeta(token);
              }}
            >
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="ADMIN_TOKEN"
                autoComplete="off"
                className="w-full flex-1 rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm text-ink outline-none placeholder:text-dim focus:border-accent/60"
              />
              <button
                type="submit"
                disabled={loadingMeta || !token.trim()}
                className="btn-gradient inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
              >
                {loadingMeta ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
                进入
              </button>
            </form>
            {authError && (
              <div className="mt-3 rounded-xl border border-err/30 bg-err/10 px-3 py-2 text-xs text-err">
                {authError}
              </div>
            )}
          </section>
        )}

        {meta && (
          <div className="space-y-3">
            {/* 视图切换：模板调试 / Trace 调试 */}
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="tablist"
                aria-label="调试视图"
                className="inline-flex rounded-lg border border-line bg-panel p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'playground'}
                  onClick={() => switchView('playground')}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-xs transition',
                    view === 'playground' ? 'bg-accent/15 font-medium text-ink' : 'text-muted hover:text-ink',
                  )}
                >
                  模板调试
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'trace'}
                  onClick={() => switchView('trace')}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-xs transition',
                    view === 'trace' ? 'bg-accent/15 font-medium text-ink' : 'text-muted hover:text-ink',
                  )}
                >
                  Trace 调试
                </button>
              </div>
              <span className="text-[11px] text-dim">traceId = runId：知道某次链路的 traceId，就从这里一路追下去</span>
            </div>

            {view === 'trace' && (
              <DebugTracePanel
                key={traceId}
                token={token.trim()}
                initialTraceId={traceId}
                onTraceChange={handleTraceChange}
                onUseReplay={applyReplay}
              />
            )}

            {view === 'playground' && (
              <>
                {replaySource && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-accent/30 bg-accent/10 px-3 py-2 text-[11px] text-accent">
                    <span>
                      已从 trace <span className="font-mono">{replaySource}</span>{' '}
                      带入重建上下文（按记录引用重建，非当时快照）；可直接修改左侧输入后试跑。
                    </span>
                    <button
                      type="button"
                      onClick={() => setReplaySource(null)}
                      className="ml-auto text-accent/80 hover:text-accent"
                    >
                      知道了
                    </button>
                  </div>
                )}
                {/* 角色切换 */}
                <div className="flex flex-wrap gap-1.5">
                  {meta.agents.map((a) => (
                    <button
                      key={a.key}
                      type="button"
                      aria-pressed={agent === a.key}
                      onClick={() => selectAgent(a.key)}
                      className={cn(
                        'flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition',
                        agent === a.key
                          ? 'border-accent/60 bg-accent/15 text-ink'
                          : 'border-line bg-panel text-muted hover:border-line-2 hover:text-ink',
                      )}
                    >
                      <span className="font-semibold">{a.name}</span>
                      <span className="text-[11px] opacity-80">{a.label}</span>
                    </button>
                  ))}
                </div>

                {/* 当前角色信息 */}
                {current && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-line bg-panel px-3 py-2 text-[11px] text-muted">
                    <span className="font-medium text-ink">
                      {current.name} · {current.role}
                    </span>
                    <span>{current.description}</span>
                    <span className="ml-auto flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-dim">
                      <Chip>模型 {current.model}</Chip>
                      <Chip>role {current.modelRole}</Chip>
                      <Chip>max_tokens {current.maxOutputTokens}</Chip>
                      <Chip>prompt {meta.promptVersion}</Chip>
                      <span
                        className={cn(
                          'rounded-full border px-2 py-0.5',
                          meta.llm.mode === 'live'
                            ? 'border-ok/25 bg-ok/10 text-ok'
                            : 'border-line-2 bg-panel-2 text-muted',
                        )}
                      >
                        {meta.llm.mode === 'live' ? 'LIVE' : 'MOCK'}
                      </span>
                    </span>
                  </div>
                )}

                <div className="grid gap-4 lg:grid-cols-[minmax(0,430px)_minmax(0,1fr)]">
                  {/* ─── 左：输入 ─── */}
                  <section className="rounded-2xl border border-line bg-panel p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h2 className="text-sm font-semibold">输入</h2>
                      {ctxLoading && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-dim">
                          <LoaderCircle className="size-3 animate-spin" />
                          装配上下文…
                        </span>
                      )}
                    </div>
                    <div className="space-y-3">
                      {usesPrompt && (
                        <>
                          <Field label="评测示例" hint="docs/eval/prompts.json">
                            <select value={evalSel} onChange={(e) => pickEval(e.target.value)} className={INPUT_CLASS}>
                              <option value="">— 选择一条评测需求填入 —</option>
                              {meta.evalPrompts.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.id} · {p.prompt}
                                </option>
                              ))}
                            </select>
                          </Field>
                          <Field label="用户需求" hint={`${prompt.length} 字符`}>
                            <textarea
                              rows={3}
                              value={prompt}
                              onChange={(e) => setPrompt(e.target.value)}
                              placeholder="一句话需求，例如：做一个极简记账本…"
                              className={INPUT_CLASS}
                            />
                          </Field>
                        </>
                      )}

                      {current?.needs.includes('plan') && (
                        <Field
                          label="产品计划（Plan JSON）"
                          hint={planError ? `解析失败：${planError}` : '与 Emma 输出同构'}
                        >
                          <textarea
                            rows={9}
                            value={planText}
                            onChange={(e) => setPlanText(e.target.value)}
                            spellCheck={false}
                            className={cn(
                              INPUT_CLASS,
                              'font-mono text-[11px] leading-relaxed',
                              planError && 'border-err/50',
                            )}
                          />
                        </Field>
                      )}

                      {current?.needs.includes('html') && (
                        <Field label="当前应用 HTML" hint={`${htmlText.length} 字符 · 示例故意留了未定义函数`}>
                          <textarea
                            rows={7}
                            value={htmlText}
                            onChange={(e) => setHtmlText(e.target.value)}
                            spellCheck={false}
                            className={cn(INPUT_CLASS, 'font-mono text-[11px] leading-relaxed')}
                          />
                        </Field>
                      )}

                      {current?.needs.includes('instruction') && (
                        <Field label="修改指令" hint={`${instruction.length} 字符`}>
                          <textarea
                            rows={2}
                            value={instruction}
                            onChange={(e) => setInstruction(e.target.value)}
                            className={INPUT_CLASS}
                          />
                        </Field>
                      )}

                      {current?.needs.includes('error') && (
                        <Field label="校验 / 运行错误" hint={`${errorText.length} 字符`}>
                          <textarea
                            rows={2}
                            value={errorText}
                            onChange={(e) => setErrorText(e.target.value)}
                            className={INPUT_CLASS}
                          />
                        </Field>
                      )}

                      <details className="rounded-xl border border-line bg-panel-2/50 px-3 py-2">
                        <summary className="cursor-pointer select-none text-xs text-muted">
                          高级：上下文覆盖 &amp; 输出上限（仅本次试跑生效，不改代码）
                        </summary>
                        <div className="mt-3 space-y-3">
                          <div className="space-y-1.5">
                            <label className="flex items-center gap-2 text-[11px] text-muted">
                              <input
                                type="checkbox"
                                checked={overrideSystemOn}
                                onChange={(e) => {
                                  setOverrideSystemOn(e.target.checked);
                                  if (e.target.checked && !overrideSystem) setOverrideSystem(ctx?.system ?? '');
                                }}
                                className="accent-[var(--color-accent)]"
                              />
                              覆盖 system prompt
                            </label>
                            {overrideSystemOn && (
                              <textarea
                                rows={4}
                                value={overrideSystem}
                                onChange={(e) => setOverrideSystem(e.target.value)}
                                spellCheck={false}
                                placeholder="留空 = 使用真实模板"
                                className={cn(INPUT_CLASS, 'font-mono text-[11px] leading-relaxed')}
                              />
                            )}
                          </div>
                          <div className="space-y-1.5">
                            <label className="flex items-center gap-2 text-[11px] text-muted">
                              <input
                                type="checkbox"
                                checked={overrideUserOn}
                                onChange={(e) => {
                                  setOverrideUserOn(e.target.checked);
                                  if (e.target.checked && !overrideUser) setOverrideUser(ctx?.user ?? '');
                                }}
                                className="accent-[var(--color-accent)]"
                              />
                              覆盖 user message
                            </label>
                            {overrideUserOn && (
                              <textarea
                                rows={4}
                                value={overrideUser}
                                onChange={(e) => setOverrideUser(e.target.value)}
                                spellCheck={false}
                                placeholder="留空 = 使用真实模板"
                                className={cn(INPUT_CLASS, 'font-mono text-[11px] leading-relaxed')}
                              />
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={fillFromContext}
                              disabled={!ctx}
                              className="rounded-lg border border-line-2 bg-panel-2 px-2.5 py-1.5 text-[11px] text-muted transition hover:text-ink disabled:opacity-40"
                            >
                              把当前上下文填入覆盖区
                            </button>
                            <label className="flex items-center gap-1.5 text-[11px] text-muted">
                              max_tokens
                              <input
                                type="number"
                                min={64}
                                max={8192}
                                value={maxOut}
                                onChange={(e) => setMaxOut(e.target.value)}
                                placeholder={current ? String(current.maxOutputTokens) : ''}
                                className="w-20 rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-[11px] text-ink outline-none placeholder:text-dim focus:border-accent/60"
                              />
                            </label>
                          </div>
                        </div>
                      </details>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void runOnce()}
                          disabled={running || !meta}
                          className="btn-gradient inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                        >
                          {running ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
                          {running ? '试跑中…' : '试跑一次'}
                        </button>
                        {result && (
                          <button
                            type="button"
                            onClick={() => {
                              setResult(null);
                              setRunError(null);
                              setRunKey(null);
                            }}
                            className="rounded-lg border border-line-2 bg-panel-2 px-3 py-2 text-xs text-muted transition hover:text-ink"
                          >
                            清空结果
                          </button>
                        )}
                        {(overrideSystemOn || overrideUserOn) && (
                          <span className="rounded-full border border-warn/30 bg-warn/10 px-2 py-0.5 text-[10px] text-warn">
                            覆盖已开启
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] leading-relaxed text-dim">
                        试跑走真实 provider（当前 {meta.llm.mode === 'live' ? `live · ${meta.llm.model}` : 'Mock'}
                        ），与编排同一套模型路由与解析校验；不写 runs、不计配额。
                      </p>
                    </div>
                  </section>

                  {/* ─── 右：上下文 + 结果 ─── */}
                  <div className="min-w-0 space-y-4">
                    <section className="rounded-2xl border border-line bg-panel">
                      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
                        <h2 className="text-sm font-semibold">上下文</h2>
                        {ctx && <span className="text-[11px] text-dim">{ctx.contextParts.join(' + ')}</span>}
                        {ctx && (
                          <div className="ml-auto flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-dim">
                            <Chip>system {ctx.stats.systemChars}</Chip>
                            <Chip>user {ctx.stats.userChars}</Chip>
                            <Chip>≈ {ctx.stats.estPromptTokens} tokens</Chip>
                            <Chip>
                              max_tokens {Number(maxOut) > 0 ? Math.floor(Number(maxOut)) : ctx.maxOutputTokens}
                            </Chip>
                            <button
                              type="button"
                              onClick={() => void copy('ctx-all', requestJson)}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-muted transition hover:bg-panel-3 hover:text-ink"
                            >
                              {copied === 'ctx-all' ? (
                                <Check className="size-3 text-ok" />
                              ) : (
                                <Copy className="size-3" />
                              )}
                              {copied === 'ctx-all' ? '已复制' : '复制请求体'}
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="space-y-3 p-4">
                        {ctxError && (
                          <div className="rounded-xl border border-err/30 bg-err/10 px-3 py-2 text-xs text-err">
                            {ctxError}
                          </div>
                        )}
                        {!ctx && !ctxError && <div className="py-8 text-center text-xs text-dim">正在装配上下文…</div>}
                        {ctx && (
                          <>
                            <LargeBlock
                              key={`sys-${agent}`}
                              label="System"
                              hint={`${ctx.stats.systemChars} 字符`}
                              text={ctx.system}
                              copied={copied === 'ctx-system'}
                              onCopy={() => void copy('ctx-system', ctx.system)}
                            />
                            <LargeBlock
                              key={`usr-${agent}`}
                              label="User"
                              hint={`${ctx.stats.userChars} 字符`}
                              text={ctx.user}
                              copied={copied === 'ctx-user'}
                              onCopy={() => void copy('ctx-user', ctx.user)}
                            />
                            <details className="rounded-xl border border-line bg-panel-2/50 px-3 py-2">
                              <summary className="cursor-pointer select-none text-xs text-muted">
                                请求体（JSON）· model / messages / max_tokens
                              </summary>
                              <pre className="scroll-thin mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-muted">
                                {requestJson}
                              </pre>
                            </details>
                          </>
                        )}
                      </div>
                    </section>

                    <section className="rounded-2xl border border-line bg-panel">
                      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
                        <h2 className="text-sm font-semibold">运行结果</h2>
                        {result && (
                          <div className="ml-auto flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
                            <span
                              className={cn(
                                'rounded px-1.5 py-0.5 font-medium',
                                result.ok ? 'bg-ok/15 text-ok' : 'bg-err/15 text-err',
                              )}
                            >
                              {result.ok ? 'ok' : 'failed'}
                            </span>
                            <Chip>{result.model}</Chip>
                            <Chip>耗时 {ms(result.durationMs)}</Chip>
                            <Chip>TTFT {ms(result.ttftMs)}</Chip>
                            <Chip>
                              tokens {result.usage.promptTokens}+{result.usage.completionTokens}
                            </Chip>
                            <Chip>cost {result.usage.costEst}</Chip>
                            <Chip>max_tokens {result.maxOutputTokens}</Chip>
                            {result.overridden.system && (
                              <span className="rounded-full border border-warn/30 bg-warn/10 px-2 py-0.5 text-warn">
                                已覆盖 system
                              </span>
                            )}
                            {result.overridden.user && (
                              <span className="rounded-full border border-warn/30 bg-warn/10 px-2 py-0.5 text-warn">
                                已覆盖 user
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="space-y-3 p-4">
                        {running && (
                          <div className="flex items-center gap-2 py-6 text-xs text-muted">
                            <LoaderCircle className="size-4 animate-spin" />
                            正在调用 {current?.model ?? '模型'} …（构建类输出约 30–60s）
                          </div>
                        )}
                        {runError && (
                          <div className="rounded-xl border border-err/30 bg-err/10 px-3 py-2 text-xs text-err">
                            {runError}
                          </div>
                        )}
                        {!running && !runError && !result && (
                          <div className="py-6 text-center text-xs text-dim">
                            点击「试跑一次」查看模型的原始输出、解析结果与契约校验报告。
                          </div>
                        )}
                        {result && (
                          <>
                            {runKey !== null && runKey !== fingerprint && (
                              <div className="rounded-xl border border-warn/30 bg-warn/10 px-3 py-2 text-[11px] text-warn">
                                输入已变化，以下为上一次试跑的结果。
                              </div>
                            )}
                            {result.error && (
                              <div className="rounded-xl border border-err/30 bg-err/10 px-3 py-2 text-xs text-err">
                                <span className="font-mono">{result.error.code}</span> · {result.error.message}
                                {result.text ? '（已保留出错前产出的部分输出）' : ''}
                              </div>
                            )}
                            {result.result && <AnalysisView analysis={result.result} />}
                            <LargeBlock
                              key={`out-${runKey ?? ''}-${result.durationMs}`}
                              label="原始输出"
                              hint={`${result.text.length} 字符`}
                              text={result.text || '（空）'}
                              copied={copied === 'out-text'}
                              onCopy={() => void copy('out-text', result.text)}
                            />
                          </>
                        )}
                      </div>
                    </section>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

// ─── 小组件 ───────────────────────────────────────────────────────────────────

function Chip({ children }: { children: ReactNode }) {
  return <span className="rounded-md border border-line bg-panel-2 px-1.5 py-0.5 text-[10.5px]">{children}</span>;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 flex items-baseline justify-between gap-2 text-[11px] text-muted">
        <span>{label}</span>
        {hint && <span className="truncate font-mono text-[10.5px] text-dim">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

function LargeBlock({
  label,
  hint,
  text,
  copied,
  onCopy,
  defaultExpanded = false,
}: {
  label: string;
  hint?: string;
  text: string;
  copied: boolean;
  onCopy: () => void;
  defaultExpanded?: boolean;
}) {
  const [open, setOpen] = useState(defaultExpanded);
  const collapsible = text.split('\n').length > 6 || text.length > 420;
  return (
    <div className="rounded-xl border border-line bg-panel-2/50">
      <div className="flex items-center gap-2 px-3 py-2">
        <span className="font-mono text-[11px] font-medium tracking-wide text-ink">{label}</span>
        {hint && <span className="font-mono text-[10.5px] text-dim">{hint}</span>}
        <div className="ml-auto flex items-center gap-1.5">
          {collapsible && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="rounded-md px-2 py-0.5 text-[11px] text-muted transition hover:bg-panel-3 hover:text-ink"
            >
              {open ? '收起' : '展开全文'}
            </button>
          )}
          <button
            type="button"
            onClick={onCopy}
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-muted transition hover:bg-panel-3 hover:text-ink"
          >
            {copied ? <Check className="size-3 text-ok" /> : <Copy className="size-3" />}
            {copied ? '已复制' : '复制'}
          </button>
        </div>
      </div>
      <pre
        className={cn(
          'scroll-thin whitespace-pre-wrap break-words border-t border-line px-3 py-2 font-mono text-[11px] leading-relaxed text-muted',
          open ? 'max-h-[60vh] overflow-auto' : collapsible ? 'max-h-28 overflow-hidden' : '',
        )}
      >
        {text}
      </pre>
    </div>
  );
}

function AnalysisView({ analysis }: { analysis: DebugAnalysis }) {
  if (analysis.kind === 'html') {
    return (
      <div className="rounded-xl border border-line bg-panel-2/50 p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-ink">契约校验</span>
          <span
            className={cn(
              'rounded px-1.5 py-0.5 text-[10px] font-medium',
              analysis.ok ? 'bg-ok/15 text-ok' : 'bg-err/15 text-err',
            )}
          >
            {analysis.ok ? '通过（无 blocker）' : '未通过'}
          </span>
          <span className="font-mono text-[10.5px] text-dim">
            抽取 {analysis.extracted ? '成功' : '失败'} · {analysis.htmlChars} 字符 · {analysis.bytes} bytes
          </span>
        </div>
        {analysis.issues.length === 0 ? (
          <p className="text-[11px] text-dim">静态契约检查未发现问题（截断由 provider 另行检测）。</p>
        ) : (
          <ul className="space-y-1">
            {analysis.issues.map((issue, idx) => (
              <li key={`${issue.code}-${idx}`} className="flex items-start gap-2 text-[11.5px] leading-relaxed">
                <span
                  className={cn(
                    'mt-0.5 rounded px-1 font-mono text-[10px]',
                    issue.severity === 'blocker' ? 'bg-err/15 text-err' : 'bg-warn/15 text-warn',
                  )}
                >
                  {issue.severity}
                </span>
                <span className="font-mono text-muted">{issue.code}</span>
                <span className="text-muted">{issue.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  const title =
    analysis.kind === 'triage'
      ? '解析结果 · TriageResult'
      : analysis.kind === 'plan'
        ? '解析结果 · Plan'
        : '解析结果 · Blueprint';
  const parsed = analysis.parsed;
  return (
    <div className="rounded-xl border border-line bg-panel-2/50 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium text-ink">{title}</span>
        {analysis.kind === 'blueprint' && !analysis.parsed && (
          <span className="rounded bg-warn/15 px-1.5 py-0.5 text-[10px] text-warn">
            解析失败 → null（编排里会丢弃蓝图）
          </span>
        )}
      </div>
      <pre className="scroll-thin max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-muted">
        {JSON.stringify(parsed, null, 2)}
      </pre>
    </div>
  );
}
