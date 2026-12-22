'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CircleAlert, Coins, LoaderCircle, ReceiptText, Sparkles } from 'lucide-react';
import { LogoMark } from '@/components/Brand';

interface CreditPackage {
  id: string;
  name: string;
  credits: number;
  priceCents: number;
  currency: string;
  description: string;
}

interface LedgerRow {
  id: string;
  type: 'recharge' | 'hold' | 'settle' | 'refund';
  amount: number;
  balanceAfter: number;
  refId: string;
  metaJson: string | null;
  meta?: Record<string, unknown> | null;
  createdAt: number;
}

interface Summary {
  balance: number;
  tokenUnit: number;
  packages: CreditPackage[];
  ledger: LedgerRow[];
}

const LEDGER_LABEL: Record<LedgerRow['type'], string> = {
  recharge: '充值',
  hold: '冻结',
  settle: '结算退回',
  refund: '失败 / 取消退回',
};

const LEDGER_TONE: Record<LedgerRow['type'], string> = {
  recharge: 'text-ok',
  hold: 'text-warn',
  settle: 'text-accent',
  refund: 'text-ok',
};

function formatPrice(cents: number, currency: string): string {
  const amount = cents / 100;
  return currency === 'CNY' ? `¥${amount.toFixed(2)}` : `${currency} ${amount.toFixed(2)}`;
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return String(ts);
  }
}

export default function BillingClient() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [packageId, setPackageId] = useState('starter');
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/billing/summary', { cache: 'no-store' });
      const data = (await res.json().catch(() => null)) as Summary | { error?: { message?: string } } | null;
      if (!res.ok || !data || !('balance' in data)) {
        setLoadError(data && 'error' in data && data.error?.message ? data.error.message : `加载失败（${res.status}）`);
        return;
      }
      setSummary(data);
      setLoadError(null);
      if (!data.packages.some((p) => p.id === packageId) && data.packages[0]) setPackageId(data.packages[0].id);
    } catch {
      setLoadError('加载失败，请检查网络后重试');
    } finally {
      setLoading(false);
    }
  }, [packageId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitRecharge(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setNotice(null);
    if (!code.trim()) {
      setError('请输入充值码');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/billing/recharge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim(), packageId }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        claimed?: number;
        credited?: number;
        balance?: number;
        error?: { message?: string };
      } | null;
      if (!res.ok || !data?.ok) {
        setError(data?.error?.message ?? `充值失败（${res.status}）`);
        return;
      }
      setNotice(`充值成功，到账 ${data.credited ?? 0} 积分，当前余额 ${data.balance ?? 0}`);
      setCode('');
      await load();
    } catch {
      setError('充值失败，请检查网络后重试');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-bg">
      <header className="sticky top-0 z-20 flex h-12 items-center gap-3 border-b border-line bg-panel/80 px-4 backdrop-blur">
        <Link
          href="/"
          className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs text-muted transition hover:bg-panel-2 hover:text-ink"
        >
          <ArrowLeft className="size-4" />
          首页
        </Link>
        <span className="h-4 w-px bg-line-2" />
        <LogoMark className="size-6 rounded-lg" />
        <h1 className="text-sm font-semibold">积分与充值</h1>
        <span className="ml-auto rounded-md border border-line-2 bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-dim">
          BILLING · Phase 1
        </span>
      </header>

      <main className="mx-auto max-w-4xl space-y-5 px-4 py-6">
        {loading && (
          <div className="flex items-center gap-2 rounded-2xl border border-line bg-panel px-4 py-6 text-sm text-muted">
            <LoaderCircle className="size-4 animate-spin" />
            正在加载账户信息…
          </div>
        )}
        {loadError && !loading && (
          <div className="flex items-center gap-2 rounded-2xl border border-err/30 bg-err/10 px-4 py-4 text-sm text-err">
            <CircleAlert className="size-4 shrink-0" />
            {loadError}
            <button type="button" onClick={() => void load()} className="ml-auto text-xs underline">
              重试
            </button>
          </div>
        )}

        {summary && (
          <>
            <section className="rounded-2xl border border-line bg-panel/85 p-5">
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-dim">
                <Coins className="size-4 text-accent" />
                当前积分余额
              </div>
              <div className="mt-2 flex flex-wrap items-end gap-3">
                <span className="font-mono text-4xl font-semibold text-ink" data-testid="billing-balance">
                  {summary.balance}
                </span>
                <span className="pb-1 text-xs text-muted">
                  积分 · 1 积分 ≈ {summary.tokenUnit.toLocaleString()} tokens
                </span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-muted">
                余额为 0 时无法启动 Agent（规划 / 构建 / 迭代 / 自愈）。每次运行先按预估冻结积分，结束后按实际 token
                用量结算并退回多余积分；失败 / 取消 / 中断全额退回。此处为 Phase 1 Mock 支付：使用充值码校验。
              </p>
            </section>

            <section className="rounded-2xl border border-line bg-panel/85 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Sparkles className="size-4 text-accent" />
                选择套餐并充值
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {summary.packages.map((pkg) => {
                  const active = pkg.id === packageId;
                  return (
                    <button
                      key={pkg.id}
                      type="button"
                      data-testid={`billing-package-${pkg.id}`}
                      onClick={() => setPackageId(pkg.id)}
                      className={`rounded-xl border p-3.5 text-left transition ${
                        active
                          ? 'border-accent/50 bg-accent/10 ring-1 ring-accent/30'
                          : 'border-line bg-panel-2/50 hover:border-line-2'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs text-muted">
                        <span>{pkg.name}</span>
                        <span className={active ? 'text-accent' : 'text-dim'}>{active ? '已选' : '选择'}</span>
                      </div>
                      <div className="mt-2 font-mono text-xl font-semibold text-ink">{pkg.credits} 积分</div>
                      <div className="mt-1 text-sm font-medium text-ink">
                        {formatPrice(pkg.priceCents, pkg.currency)}
                      </div>
                      <div className="mt-1 text-[11px] leading-relaxed text-dim">{pkg.description}</div>
                    </button>
                  );
                })}
              </div>

              <form onSubmit={submitRecharge} className="mt-5 flex flex-col gap-2 sm:flex-row">
                <input
                  type="password"
                  autoComplete="off"
                  data-testid="billing-code-input"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="请输入充值码"
                  className="min-w-0 flex-1 rounded-xl border border-line bg-bg/70 px-3 py-2.5 text-sm text-ink outline-none placeholder:text-dim focus:border-accent/60"
                />
                <button
                  type="submit"
                  data-testid="billing-recharge-submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting && <LoaderCircle className="size-4 animate-spin" />}
                  {submitting ? '校验中…' : '校验并充值'}
                </button>
              </form>
              {error && (
                <div className="mt-3 flex items-center gap-1.5 text-xs text-err" data-testid="billing-error">
                  <CircleAlert className="size-3.5 shrink-0" />
                  {error}
                </div>
              )}
              {notice && (
                <div className="mt-3 text-xs text-ok" data-testid="billing-notice">
                  {notice}
                </div>
              )}
              <p className="mt-3 text-[11px] leading-relaxed text-dim">
                Phase 1 说明：充值码即服务端 <code>ADMIN_TOKEN</code>（Mock Payment
                Provider，仅演示校验，不产生真实扣款；后续可替换为 Stripe Checkout / Webhook
                适配器，账本与结算逻辑不变）。
              </p>
            </section>

            <section className="rounded-2xl border border-line bg-panel/85 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <ReceiptText className="size-4 text-accent" />
                积分流水
                <span className="text-xs font-normal text-dim">（最近 {summary.ledger.length} 条）</span>
              </div>
              {summary.ledger.length === 0 ? (
                <div className="mt-4 rounded-xl border border-dashed border-line-2 px-4 py-8 text-center text-xs text-dim">
                  暂无流水，充值后这里会显示充值、冻结、结算与退回记录。
                </div>
              ) : (
                <div className="mt-3 divide-y divide-line/70">
                  {summary.ledger.map((row) => (
                    <div key={row.id} className="flex items-center gap-3 py-2.5 text-xs">
                      <span className={`w-24 shrink-0 font-medium ${LEDGER_TONE[row.type]}`}>
                        {LEDGER_LABEL[row.type]}
                      </span>
                      <span className={`w-16 shrink-0 font-mono font-semibold ${LEDGER_TONE[row.type]}`}>
                        {row.amount > 0 ? '+' : ''}
                        {row.amount}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-muted" title={row.refId}>
                        {row.refId}
                      </span>
                      <span className="shrink-0 font-mono text-dim">余额 {row.balanceAfter}</span>
                      <span className="hidden shrink-0 text-dim sm:inline" suppressHydrationWarning>
                        {formatTime(row.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
