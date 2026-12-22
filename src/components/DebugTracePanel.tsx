'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Check,
  CircleAlert,
  Clock,
  Copy,
  ExternalLink,
  Layers,
  LoaderCircle,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { DebugContextInput, DebugTraceResponse, TraceSpan } from '@/lib/debug/types';
import { AGENT_LABELS } from '@/lib/types';
import { cn } from '@/lib/client-utils';

interface ApiErrorShape {
  error?: { code?: string; message?: string };
}

const INPUT_CLASS =
  'w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-xs text-ink outline-none placeholder:text-dim focus:border-accent/60';

function ms(n: number): string {
  if (!n) return '0ms';
  return n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${n}ms`;
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const pad = (v: number, len = 2) => String(v).padStart(len, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function errMessage(data: unknown, fallback: string): string {
  const e = (data as ApiErrorShape | null)?.error;
  if (!e?.message) return fallback;
  return e.code ? `${e.message}（${e.code}）` : e.message;
}

async function copyText(text: string): Promise<boolean> {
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

function spanLabel(span: TraceSpan): string {
  if (span.agent) return `${AGENT_LABELS[span.agent] ?? span.agent} · ${span.agent}`;
  if (span.tool) return span.tool;
  return span.kind;
}

const STATUS_STYLE: Record<string, string> = {
  succeeded: 'bg-ok/15 text-ok',
  failed: 'bg-err/15 text-err',
  cancelled: 'bg-warn/15 text-warn',
  running: 'bg-accent/15 text-accent',
};

const KIND_STYLE: Record<string, string> = {
  triage: 'border-accent/30 bg-accent/10 text-accent',
  plan: 'border-accent/30 bg-accent/10 text-accent',
  build: 'border-ok/25 bg-ok/10 text-ok',
  edit: 'border-ok/25 bg-ok/10 text-ok',
  heal: 'border-warn/30 bg-warn/10 text-warn',
  retry: 'border-warn/30 bg-warn/10 text-warn',
  validate: 'border-line-2 bg-panel-2 text-muted',
  probe: 'border-line-2 bg-panel-2 text-muted',
  intent: 'border-line-2 bg-panel-2 text-muted',
  chat: 'border-accent/30 bg-accent/10 text-accent',
};

const TRACE_STATUS_LABEL: Record<string, string> = {
  succeeded: '链路成功',
  failed: '链路失败',
  cancelled: '已取消',
};

const TRACE_STATUS_STYLE: Record<string, string> = {
  succeeded: 'border-ok/25 bg-ok/10 text-ok',
  failed: 'border-err/25 bg-err/10 text-err',
  cancelled: 'border-warn/30 bg-warn/10 text-warn',
};

export interface DebugTracePanelProps {
  token: string;
  initialTraceId: string;
  onTraceChange: (traceId: string) => void;
  onUseReplay: (input: DebugContextInput, span: TraceSpan, traceRunId: string) => void;
}

/**
 * Trace 调试面板：
 * 输入 traceId（= runId，一次用户动作）→ 拉取该链路的全部 runs span、聚合摘要与产物，
 * 对 LLM span 按记录引用重建上下文，并一键带入模板调试台试跑。
 */
export default function DebugTracePanel({ token, initialTraceId, onTraceChange, onUseReplay }: DebugTracePanelProps) {
  const [query, setQuery] = useState(initialTraceId);
  const [data, setData] = useState<DebugTraceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const seq = useRef(0);
  const copyTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const copy = useCallback(async (key: string, text: string) => {
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(key);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(null), 1600);
  }, []);

  const load = useCallback(
    async (raw: string) => {
      const id = raw.trim();
      if (!id) return;
      const mySeq = ++seq.current;
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/debug/trace/${encodeURIComponent(id)}`, {
          headers: { 'x-admin-token': token },
          cache: 'no-store',
        });
        const body = (await res.json().catch(() => null)) as (DebugTraceResponse & ApiErrorShape) | null;
        if (mySeq !== seq.current) return;
        if (!res.ok || !body || !body.found) {
          setError(errMessage(body, `加载 trace 失败（${res.status}）`));
          setData(null);
          setSelectedId(null);
          return;
        }
        setData(body);
        const failed = body.spans.find((s) => s.status === 'failed');
        setSelectedId(failed?.id ?? body.spans[0]?.id ?? null);
      } catch (err) {
        if (mySeq !== seq.current) return;
        setError(err instanceof Error ? err.message : '加载 trace 失败');
        setData(null);
        setSelectedId(null);
      } finally {
        if (mySeq === seq.current) setLoading(false);
      }
    },
    [token],
  );

  useEffect(() => {
    const id = initialTraceId.trim();
    if (id) void load(id);
  }, [initialTraceId, load]);

  const selected = useMemo(() => data?.spans.find((s) => s.id === selectedId) ?? null, [data, selectedId]);

  function submit() {
    const id = query.trim();
    if (!id) return;
    if (id === initialTraceId.trim()) void load(id);
    else onTraceChange(id);
  }

  const totalMs = Math.max(1, data?.summary?.durationMs ?? 1);
  const startedAt = data?.summary?.startedAt ?? 0;

  return (
    <div className="space-y-3">
      {/* traceId 查询 */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-panel p-3"
      >
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-dim" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入 traceId（= runId），例如从运维台 runId / 错误卡片复制"
            spellCheck={false}
            aria-label="traceId"
            className={cn(INPUT_CLASS, 'pl-8 font-mono')}
          />
        </div>
        <button
          type="submit"
          disabled={!query.trim() || loading}
          className="btn-gradient inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-40"
        >
          {loading ? <LoaderCircle className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
          追踪
        </button>
        {initialTraceId.trim() && (
          <button
            type="button"
            onClick={() => void load(initialTraceId)}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-line-2 bg-panel-2 px-3 py-2 text-xs text-muted transition hover:text-ink disabled:opacity-40"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            刷新
          </button>
        )}
      </form>

      {!initialTraceId.trim() && !data && !error && (
        <div className="rounded-2xl border border-line bg-panel px-4 py-10 text-center">
          <div className="text-sm font-medium text-ink">按 traceId 一路追一次完整链路</div>
          <p className="mx-auto mt-1.5 max-w-xl text-xs leading-relaxed text-muted">
            <span className="font-mono text-dim">traceId = runId</span>
            ：一次用户动作（创建 / 批准 / 迭代 / 手动修复）对应一条 trace。粘贴 traceId 后可看到该链路的
            <span className="text-ink"> 步骤瀑布、耗时与 token、关联产物版本、重建上下文</span>
            ，并一键带入模板调试台试跑。
          </p>
          <p className="mt-2 text-[11px] text-dim">
            可以从项目列表卡片的 traceId 栏、项目详情页顶部的「运行链路」按钮、失败提示卡片上的「查看链路调试」，或{' '}
            <Link href="/admin" className="text-accent underline underline-offset-2">
              线上运维台
            </Link>{' '}
            的 runId 列进入。
          </p>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-2xl border border-err/30 bg-err/10 px-3.5 py-3 text-xs text-err">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1 space-y-1">
            <div>{error}</div>
            <div className="text-[11px] text-err/80">
              traceId 必须是一次真实用户动作的 runId；未启动模型调用的前置校验错误（限流 / 配额 / 幂等冲突）不会写入
              runs。
            </div>
          </div>
        </div>
      )}

      {!data && loading && (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-line bg-panel py-12 text-xs text-muted">
          <LoaderCircle className="size-4 animate-spin" />
          正在加载链路…
        </div>
      )}

      {data && data.summary && (
        <>
          {/* 摘要 */}
          <section className="rounded-2xl border border-line bg-panel p-4">
            <div className="flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      'rounded-full border px-2 py-0.5 text-[10.5px] font-medium',
                      TRACE_STATUS_STYLE[data.summary.status] ?? 'border-line-2 bg-panel-2 text-muted',
                    )}
                  >
                    {TRACE_STATUS_LABEL[data.summary.status] ?? data.summary.status}
                  </span>
                  <h2 className="text-sm font-semibold text-ink">{data.summary.action}</h2>
                  {data.project ? (
                    <Link
                      href={`/project/${data.project.id}`}
                      className="inline-flex items-center gap-1 text-xs text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
                    >
                      {data.project.title}
                      <ExternalLink className="size-3" />
                    </Link>
                  ) : (
                    <span className="text-xs text-dim">项目已删除</span>
                  )}
                  {data.project && (
                    <span className="rounded-md border border-line bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                      {data.project.status}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-dim">
                  <span>
                    traceId <span className="text-muted">{data.runId}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void copy('trace-id', data.runId)}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted transition hover:bg-panel-3 hover:text-ink"
                  >
                    {copied === 'trace-id' ? <Check className="size-3 text-ok" /> : <Copy className="size-3" />}
                    {copied === 'trace-id' ? '已复制' : '复制'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void copy('trace-json', JSON.stringify(data, null, 2))}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted transition hover:bg-panel-3 hover:text-ink"
                  >
                    {copied === 'trace-json' ? <Check className="size-3 text-ok" /> : <Copy className="size-3" />}
                    {copied === 'trace-json' ? '已复制' : '复制 JSON'}
                  </button>
                </div>
                {data.project && (
                  <div className="text-[11px] text-dim">
                    原始需求：<span className="text-muted">{data.project.initialPrompt}</span>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-dim">
                <Chip>
                  <Clock className="size-3" /> {ms(data.summary.durationMs)}
                </Chip>
                <Chip>
                  <Layers className="size-3" /> {data.summary.spanCount} spans
                </Chip>
                <Chip>
                  tokens {data.summary.promptTokens}+{data.summary.completionTokens}
                </Chip>
                <Chip>cost {data.summary.costEst}</Chip>
                {data.summary.retryCount > 0 && <Chip>retry × {data.summary.retryCount}</Chip>}
                {data.summary.healCount > 0 && <Chip>heal × {data.summary.healCount}</Chip>}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-2.5 text-[11px] text-dim">
              <span>
                开始 <span className="font-mono text-muted">{fmtTime(data.summary.startedAt)}</span>
              </span>
              <span>
                结束 <span className="font-mono text-muted">{fmtTime(data.summary.endedAt)}</span>
              </span>
              <span>
                prompt_version{' '}
                <span className="font-mono text-muted">{data.summary.promptVersions.join(', ') || '—'}</span>
              </span>
              <span>
                model <span className="font-mono text-muted">{data.summary.models.join(', ') || '—'}</span>
              </span>
              {data.summary.errorCodes.length > 0 && (
                <span className="inline-flex flex-wrap items-center gap-1">
                  error
                  {data.summary.errorCodes.map((code) => (
                    <span
                      key={code}
                      className="rounded-full border border-err/25 bg-err/10 px-2 py-0.5 font-mono text-[10.5px] text-err"
                    >
                      {code}
                    </span>
                  ))}
                </span>
              )}
            </div>

            {data.promptVersionMismatch && (
              <div className="mt-3 rounded-xl border border-warn/30 bg-warn/10 px-3 py-2 text-[11px] leading-relaxed text-warn">
                记录时的 prompt_version（
                <span className="font-mono">{data.summary.promptVersions.join(', ') || '—'}</span>
                ）与本机当前（<span className="font-mono">{data.currentPromptVersion}</span>
                ）不一致：重建上下文与重放结果仅供参考，试跑会走当前模板。
              </div>
            )}
            <p className="mt-2 text-[11px] leading-relaxed text-dim">
              runs 只持久化摘要（meta_json，不含完整 prompt / 密钥）；LLM 步骤的输入按记录引用（项目 / 计划 / 版本 /
              消息）重建，并标注「重建」，不是当时快照。
            </p>
          </section>

          {/* 瀑布 + 详情 */}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <section className="rounded-2xl border border-line bg-panel">
              <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <h2 className="text-sm font-semibold">步骤瀑布</h2>
                <span className="font-mono text-[10.5px] text-dim">按开始时间排序 · 点击查看</span>
              </div>
              <div className="space-y-1.5 p-3">
                {data.spans.map((span, idx) => {
                  const offset = Math.max(0, span.createdAt - startedAt);
                  const left = Math.min(96, (offset / totalMs) * 100);
                  const width = Math.max(1.5, Math.min(100 - left, (span.durationMs / totalMs) * 100));
                  const active = span.id === selectedId;
                  return (
                    <button
                      key={span.id}
                      type="button"
                      onClick={() => setSelectedId(span.id)}
                      aria-pressed={active}
                      className={cn(
                        'block w-full rounded-xl border px-3 py-2 text-left transition',
                        active
                          ? 'border-accent/60 bg-accent/10'
                          : 'border-line bg-panel-2/40 hover:border-line-2 hover:bg-panel-2',
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="w-6 shrink-0 font-mono text-dim">#{idx + 1}</span>
                        <span
                          className={cn(
                            'rounded border px-1.5 py-0.5 font-mono text-[10px]',
                            KIND_STYLE[span.kind] ?? 'border-line-2 bg-panel-2 text-muted',
                          )}
                        >
                          {span.kind}
                        </span>
                        <span className="font-medium text-ink">{spanLabel(span)}</span>
                        {span.model && <span className="font-mono text-[10.5px] text-dim">{span.model}</span>}
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-medium',
                            STATUS_STYLE[span.status] ?? 'bg-panel-2 text-muted',
                          )}
                        >
                          {span.status}
                        </span>
                        <span className="ml-auto font-mono text-[11px] text-muted">{ms(span.durationMs)}</span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-panel-3">
                        <div
                          className={cn(
                            'h-full rounded-full',
                            span.status === 'failed'
                              ? 'bg-err'
                              : span.status === 'cancelled'
                                ? 'bg-warn'
                                : span.kind === 'heal' || span.kind === 'retry'
                                  ? 'bg-warn'
                                  : 'bg-accent',
                          )}
                          style={{ marginLeft: `${left}%`, width: `${width}%` }}
                        />
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10.5px] text-dim">
                        <span>+{ms(offset)}</span>
                        {span.promptTokens + span.completionTokens > 0 && (
                          <span>
                            {span.promptTokens}+{span.completionTokens} tok
                          </span>
                        )}
                        {span.ttftMs > 0 && <span>ttft {ms(span.ttftMs)}</span>}
                        {span.artifact && <span className="text-muted">→ {span.artifact.label}</span>}
                        {span.errorCode && <span className="text-err">{span.errorCode}</span>}
                      </div>
                    </button>
                  );
                })}
                {data.spans.length === 0 && <div className="py-8 text-center text-xs text-dim">该 trace 没有 span</div>}
              </div>
            </section>

            {/* span 详情 */}
            <section className="min-w-0 rounded-2xl border border-line bg-panel">
              <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
                <h2 className="text-sm font-semibold">步骤详情</h2>
                {selected && (
                  <span className="font-mono text-[10.5px] text-dim">
                    {selected.kind} · {selected.id.slice(0, 8)}
                  </span>
                )}
                {selected && (
                  <div className="ml-auto flex items-center gap-1.5">
                    {selected.replay && (
                      <button
                        type="button"
                        onClick={() => onUseReplay(selected.replay!.input, selected, data.runId)}
                        className="btn-gradient inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        带入调试台试跑 <ArrowRight className="size-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void copy(`span-${selected.id}`, JSON.stringify(selected, null, 2))}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted transition hover:bg-panel-3 hover:text-ink"
                    >
                      {copied === `span-${selected.id}` ? (
                        <Check className="size-3 text-ok" />
                      ) : (
                        <Copy className="size-3" />
                      )}
                      {copied === `span-${selected.id}` ? '已复制' : '复制 span'}
                    </button>
                  </div>
                )}
              </div>
              <div className="space-y-3 p-4">
                {!selected && <div className="py-8 text-center text-xs text-dim">点击左侧步骤查看详情</div>}
                {selected && (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'rounded border px-1.5 py-0.5 font-mono text-[10px]',
                          KIND_STYLE[selected.kind] ?? 'border-line-2 bg-panel-2 text-muted',
                        )}
                      >
                        {selected.kind}
                      </span>
                      <span className="text-xs font-medium text-ink">{spanLabel(selected)}</span>
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[10px] font-medium',
                          STATUS_STYLE[selected.status] ?? 'bg-panel-2 text-muted',
                        )}
                      >
                        {selected.status}
                      </span>
                      {selected.errorCode && (
                        <span className="rounded-full border border-err/25 bg-err/10 px-2 py-0.5 font-mono text-[10.5px] text-err">
                          {selected.errorCode}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 font-mono text-[10.5px] text-dim sm:grid-cols-3">
                      <Chip>{fmtTime(selected.createdAt)}</Chip>
                      <Chip>耗时 {ms(selected.durationMs)}</Chip>
                      <Chip>TTFT {ms(selected.ttftMs)}</Chip>
                      <Chip>
                        tokens {selected.promptTokens}+{selected.completionTokens}
                      </Chip>
                      <Chip>cost {selected.costEst}</Chip>
                      <Chip>prompt {selected.promptVersion || '—'}</Chip>
                      {selected.model && <Chip>model {selected.model}</Chip>}
                      {selected.tool && <Chip>tool {selected.tool}</Chip>}
                      <Chip>runId {selected.runId.slice(0, 8)}</Chip>
                    </div>

                    {selected.artifact && (
                      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel-2/50 px-3 py-2 text-[11px]">
                        <span className="text-dim">关联产物</span>
                        <span className="text-ink">{selected.artifact.label}</span>
                        {selected.artifact.versionId && (
                          <span className="font-mono text-[10px] text-dim">
                            version {selected.artifact.versionId.slice(0, 8)}
                          </span>
                        )}
                        {data.project && (
                          <Link
                            href={`/project/${data.project.id}`}
                            className="ml-auto inline-flex items-center gap-1 text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
                          >
                            打开项目 <ExternalLink className="size-3" />
                          </Link>
                        )}
                      </div>
                    )}

                    <div className="rounded-xl border border-line bg-panel-2/50">
                      <div className="border-b border-line px-3 py-2 text-[11px] font-medium text-ink">meta_json</div>
                      {selected.metaParseError ? (
                        <div className="px-3 py-2 text-[11px] text-warn">
                          meta_json 解析失败（已保留原始 span 信息）
                        </div>
                      ) : (
                        <pre className="scroll-thin max-h-48 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-[11px] leading-relaxed text-muted">
                          {selected.meta ? JSON.stringify(selected.meta, null, 2) : '（无 meta）'}
                        </pre>
                      )}
                    </div>

                    {selected.replay ? (
                      <div className="rounded-xl border border-accent/30 bg-accent/5 p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-ink">重建上下文（带入调试台试跑）</span>
                          <span className="rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] text-accent">
                            重建 · 非当时快照
                          </span>
                          {selected.replay.promptVersionMismatch && (
                            <span className="rounded-full border border-warn/30 bg-warn/10 px-2 py-0.5 text-[10px] text-warn">
                              prompt_version 不一致
                            </span>
                          )}
                        </div>
                        <p className="mt-1.5 text-[11px] leading-relaxed text-dim">
                          按记录引用（项目需求 / 计划 / 当时基础版本 HTML /
                          对应消息）重建该步骤输入；带入后可修改再试跑，试跑 不写 runs、不计配额。
                        </p>
                        <div className="mt-2 space-y-1.5">
                          <ReplayRow
                            label="agent"
                            value={`${selected.replay.input.agent} · ${AGENT_LABELS[selected.replay.input.agent] ?? ''}`}
                          />
                          {typeof selected.replay.input.prompt === 'string' && (
                            <ReplayBlock label="用户需求 prompt" text={selected.replay.input.prompt} />
                          )}
                          {selected.replay.input.instruction != null && (
                            <ReplayBlock label="修改指令 instruction" text={selected.replay.input.instruction} />
                          )}
                          {selected.replay.input.errorMessage != null && (
                            <ReplayBlock label="运行错误 errorMessage" text={selected.replay.input.errorMessage} />
                          )}
                          {selected.replay.input.plan != null && (
                            <ReplayBlock
                              label="产品计划 plan"
                              text={JSON.stringify(selected.replay.input.plan, null, 2)}
                              mono
                              collapsed
                            />
                          )}
                          {selected.replay.input.currentHtml != null && (
                            <ReplayBlock
                              label={`当前 HTML（${selected.replay.input.currentHtml.length} 字符）`}
                              text={selected.replay.input.currentHtml}
                              mono
                              collapsed
                            />
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onUseReplay(selected.replay!.input, selected, data.runId)}
                          className="btn-gradient mt-3 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          带入调试台试跑 <ArrowRight className="size-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-line bg-panel-2/50 px-3 py-2.5 text-[11px] leading-relaxed text-dim">
                        {selected.replayBlockedReason ?? '该步骤不支持重放'}
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-line bg-panel-2 px-1.5 py-0.5 text-[10.5px]">
      {children}
    </span>
  );
}

function ReplayRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px]">
      <span className="font-mono text-dim">{label}</span>
      <span className="text-muted">{value}</span>
    </div>
  );
}

function ReplayBlock({
  label,
  text,
  mono,
  collapsed,
}: {
  label: string;
  text: string;
  mono?: boolean;
  collapsed?: boolean;
}) {
  const body = (
    <pre
      className={cn(
        'scroll-thin max-h-48 overflow-auto whitespace-pre-wrap break-words border-t border-line px-3 py-2 text-[11px] leading-relaxed text-muted',
        mono && 'font-mono',
      )}
    >
      {text}
    </pre>
  );
  if (collapsed) {
    return (
      <details className="rounded-xl border border-line bg-panel-2/50">
        <summary className="cursor-pointer select-none px-3 py-2 text-[11px] text-muted">{label}</summary>
        {body}
      </details>
    );
  }
  return (
    <div className="rounded-xl border border-line bg-panel-2/50">
      <div className="px-3 py-2 text-[11px] text-muted">{label}</div>
      {body}
    </div>
  );
}
