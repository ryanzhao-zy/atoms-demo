'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, LoaderCircle, RefreshCw } from 'lucide-react';
import type { RunDTO } from '@/lib/types';
import type { AnalyticsReport } from '@/lib/analytics/core';
import { cn } from '@/lib/client-utils';
import { LogoMark } from '@/components/Brand';
import AdminAnalytics from '@/components/AdminAnalytics';

interface Summary {
  total: number;
  today: number;
  succeeded: number;
  failed: number;
  successRate: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  ttftP50Ms: number;
  totalCost: number;
  totalTokens: number;
  healRuns: number;
  errorTop: { code: string; count: number }[];
}

const TOKEN_KEY = 'nucleus_admin_token';

function ms(n: number): string {
  if (!n) return '–';
  return n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${n}ms`;
}

function tzLabel(offsetMinutes: number): string {
  if (offsetMinutes === 0) return 'UTC';
  const sign = offsetMinutes > 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

export default function AdminClient() {
  const [token, setToken] = useState('');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [runs, setRuns] = useState<RunDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [traceQuery, setTraceQuery] = useState('');
  const [analytics, setAnalytics] = useState<AnalyticsReport | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  const loadAnalytics = useCallback(async (tk: string) => {
    if (!tk.trim()) return;
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const res = await fetch('/api/admin/analytics?days=7', {
        headers: { 'x-admin-token': tk.trim() },
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => null)) as (AnalyticsReport & { error?: { message?: string } }) | null;
      if (!res.ok || !data) {
        setAnalyticsError(data?.error?.message ?? `分析数据请求失败（${res.status}）`);
        return;
      }
      setAnalytics(data);
    } catch (err) {
      setAnalyticsError(err instanceof Error ? err.message : '分析数据请求失败');
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  const load = useCallback(
    async (tk: string) => {
      if (!tk.trim()) return;
      const trimmed = tk.trim();
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/admin/runs?limit=300', {
          headers: { 'x-admin-token': trimmed },
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => null)) as {
          summary?: Summary;
          runs?: RunDTO[];
          error?: { message?: string };
        } | null;
        if (!res.ok) {
          setError(data?.error?.message ?? `请求失败（${res.status}）`);
          setSummary(null);
          setRuns([]);
          return;
        }
        setSummary(data?.summary ?? null);
        setRuns(data?.runs ?? []);
        try {
          sessionStorage.setItem(TOKEN_KEY, trimmed);
        } catch {
          /* ignore */
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : '请求失败');
      } finally {
        setLoading(false);
      }
      void loadAnalytics(trimmed);
    },
    [loadAnalytics],
  );

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(TOKEN_KEY);
      if (saved) {
        setToken(saved);
        void load(saved);
      }
    } catch {
      /* ignore */
    }
  }, [load]);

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
        <h1 className="shrink-0 whitespace-nowrap text-sm font-semibold">线上运维台</h1>
        <span className="hidden shrink-0 rounded-md border border-line-2 bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-dim md:inline">
          OPS · runs
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <span className="hidden text-[11px] text-dim xl:inline">traceId = runId · prompt_version · error_code</span>
          <Link
            href="/debug"
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs text-muted transition hover:bg-panel-2 hover:text-ink"
          >
            调试工具台 →
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-5">
        <div className="flex items-center gap-2">
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void load(token);
            }}
            placeholder="ADMIN_TOKEN"
            className="w-64 rounded-lg border border-line bg-panel px-3 py-2 text-sm text-ink outline-none placeholder:text-dim focus:border-accent/60"
          />
          <button
            type="button"
            onClick={() => void load(token)}
            disabled={loading || !token.trim()}
            className="btn-gradient inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
          >
            {loading ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            加载
          </button>
          {summary && (
            <button
              type="button"
              onClick={() => void load(token)}
              className="rounded-lg border border-line-2 bg-panel-2 px-3 py-2 text-xs text-muted hover:text-ink"
            >
              刷新
            </button>
          )}
          <form
            className="ml-auto flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const id = traceQuery.trim();
              if (id) window.location.href = `/debug?trace=${encodeURIComponent(id)}`;
            }}
          >
            <input
              value={traceQuery}
              onChange={(e) => setTraceQuery(e.target.value)}
              placeholder="traceId（= runId）"
              aria-label="traceId 查询"
              spellCheck={false}
              className="w-44 rounded-lg border border-line bg-panel px-2.5 py-2 font-mono text-[11px] text-ink outline-none placeholder:text-dim focus:border-accent/60"
            />
            <button
              type="submit"
              disabled={!traceQuery.trim()}
              className="rounded-lg border border-line-2 bg-panel-2 px-2.5 py-2 text-xs text-muted transition hover:text-ink disabled:opacity-40"
            >
              追踪
            </button>
          </form>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-err/30 bg-err/10 px-3 py-2 text-sm text-err">{error}</div>
        )}

        {summary && (
          <>
            <section className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <Stat label="今日 runs" value={String(summary.today)} sub={`累计 ${summary.total}`} />
              <Stat
                label="成功率"
                value={`${(summary.successRate * 100).toFixed(1)}%`}
                sub={`成功 ${summary.succeeded} · 失败 ${summary.failed}`}
              />
              <Stat
                label="LLM P50 / P95 / P99"
                value={`${ms(summary.p50Ms)} / ${ms(summary.p95Ms)}`}
                sub={`P99 ${ms(summary.p99Ms)}`}
              />
              <Stat label="TTFT P50" value={ms(summary.ttftP50Ms)} sub="首 token" />
              <Stat label="成本估算" value={String(summary.totalCost)} sub={`${summary.totalTokens} tokens`} />
              <Stat label="自愈 runs" value={String(summary.healRuns)} sub="kind = heal" />
            </section>

            {summary.errorTop.length > 0 && (
              <section className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-dim">失败原因 Top：</span>
                {summary.errorTop.map((e) => (
                  <span
                    key={e.code}
                    className="rounded-full border border-err/25 bg-err/10 px-2.5 py-1 font-mono text-[11px] text-err"
                  >
                    {e.code} × {e.count}
                  </span>
                ))}
              </section>
            )}

            <section className="mt-8" data-testid="analytics-section">
              <div>
                <h2 className="text-sm font-semibold text-ink">Token 消耗动作（PV / UV）</h2>
                <p className="mt-0.5 text-[11px] text-dim">
                  只统计会消费 token 的动作（创建规划 / 构建 / 重新规划 / 迭代 / 修复）
                  {analytics
                    ? ` · 自然日 ${tzLabel(analytics.tzOffsetMinutes)}（${analytics.sinceDay} ~ ${analytics.today}）`
                    : ''}{' '}
                  · UV 按匿名 owner 去重 · 种子项目不计入
                </p>
              </div>
              {analyticsError && (
                <div className="mt-3 rounded-xl border border-err/30 bg-err/10 px-3 py-2 text-sm text-err">
                  {analyticsError}
                </div>
              )}
              <div className="mt-4">
                {analytics ? (
                  <AdminAnalytics report={analytics} dimmed={analyticsLoading} />
                ) : !analyticsError ? (
                  <div className="rounded-2xl border border-line bg-panel px-3 py-8 text-center text-xs text-dim">
                    {analyticsLoading ? '加载埋点数据…' : '暂无埋点数据'}
                  </div>
                ) : null}
              </div>
            </section>

            <section className="mt-8 overflow-x-auto rounded-2xl border border-line bg-panel">
              <table className="w-full min-w-[960px] text-left text-xs">
                <thead className="border-b border-line text-[10px] uppercase tracking-wider text-dim">
                  <tr>
                    <th className="px-3 py-2.5">时间</th>
                    <th className="px-3 py-2.5">kind</th>
                    <th className="px-3 py-2.5">agent / tool</th>
                    <th className="px-3 py-2.5">status</th>
                    <th className="px-3 py-2.5">model</th>
                    <th className="px-3 py-2.5">prompt</th>
                    <th className="px-3 py-2.5">tokens</th>
                    <th className="px-3 py-2.5">耗时</th>
                    <th className="px-3 py-2.5">TTFT</th>
                    <th className="px-3 py-2.5">cost</th>
                    <th className="px-3 py-2.5">error</th>
                    <th className="px-3 py-2.5">runId</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.id} className="border-b border-line/60 last:border-0">
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-dim">
                        {new Date(r.createdAt).toLocaleTimeString('zh-CN', { hour12: false })}
                      </td>
                      <td className="px-3 py-2 font-mono text-ink">{r.kind}</td>
                      <td className="px-3 py-2 text-muted">
                        {r.agent ?? '—'}
                        {r.tool ? ` · ${r.tool}` : ''}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-medium',
                            r.status === 'succeeded'
                              ? 'bg-ok/15 text-ok'
                              : r.status === 'failed'
                                ? 'bg-err/15 text-err'
                                : 'bg-warn/15 text-warn',
                          )}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td
                        className="max-w-[140px] truncate px-3 py-2 font-mono text-[11px] text-muted"
                        title={r.model ?? ''}
                      >
                        {r.model ?? '—'}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-dim">{r.promptVersion || '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-muted">
                        {r.promptTokens}+{r.completionTokens}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-muted">
                        {ms(r.durationMs)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-muted">{ms(r.ttftMs)}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-muted">{r.costEst}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-err">{r.errorCode ?? '—'}</td>
                      <td className="px-3 py-2 font-mono text-[10px]" title={r.runId}>
                        <Link
                          href={`/debug?trace=${encodeURIComponent(r.runId)}`}
                          className="text-accent underline decoration-accent/40 underline-offset-2 transition hover:decoration-accent"
                          aria-label={`追踪 runId ${r.runId}`}
                        >
                          {r.runId.slice(0, 8)}
                        </Link>
                      </td>
                    </tr>
                  ))}
                  {runs.length === 0 && (
                    <tr>
                      <td colSpan={12} className="px-3 py-8 text-center text-dim">
                        暂无 runs
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel p-3">
      <div className="text-[10px] uppercase tracking-wider text-dim">{label}</div>
      <div className="mt-1 font-mono text-lg font-semibold text-ink">{value}</div>
      {sub && <div className="mt-0.5 text-[10px] text-dim">{sub}</div>}
    </div>
  );
}
