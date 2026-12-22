import type { Store } from '../store/types.ts';
import type { CreditLedgerDTO } from '../types.ts';
import {
  CREDIT_PACKAGES,
  creditTokenUnit,
  creditsForTokens,
  estimateCredits,
  getCreditPackage,
  type BillingJobKind,
  type CreditPackage,
} from './pricing.ts';
import { getPaymentProvider, isAdminTokenConfigured } from './providers.ts';

export {
  CREDIT_PACKAGES,
  creditTokenUnit,
  creditsForTokens,
  estimateCredits,
  getCreditPackage,
  getPaymentProvider,
  isAdminTokenConfigured,
  type BillingJobKind,
  type CreditPackage,
};

export interface HoldCreditsResult {
  ok: boolean;
  hold: number;
  balance: number;
  needed?: number;
}

/**
 * 冻结积分（准入）：按一次用户动作的预估 hold 原子扣减，refId = runId（幂等）。
 * 余额不足返回 ok=false 且不产生任何变动（调用方返回 402 INSUFFICIENT_CREDITS）。
 */
export async function holdCredits(
  store: Store,
  owner: string,
  runId: string,
  kind: BillingJobKind,
  opts: { fast?: boolean } = {},
): Promise<HoldCreditsResult> {
  const hold = estimateCredits(kind, opts);
  const res = await store.applyCreditEntry({
    owner,
    type: 'hold',
    amount: -hold,
    refId: runId,
    metaJson: JSON.stringify({ kind, estimate: hold, fast: opts.fast ?? false }),
  });
  if (!res.ok) return { ok: false, hold, needed: hold, balance: res.balance };
  return { ok: true, hold, balance: res.balance };
}

/**
 * 失败 / 取消 / 中断 → 全额退回该 run 的 hold（按 runId 幂等，已有 settle/refund 则不重复）。
 */
export async function refundRunCredits(
  store: Store,
  owner: string,
  runId: string,
  reason: string,
  now = Date.now(),
): Promise<{ refunded: number } | null> {
  if (!owner || owner === 'seed') return null;
  const hold = await store.getCreditEntry(owner, 'hold', runId);
  if (!hold) return null;
  if ((await store.getCreditEntry(owner, 'settle', runId)) || (await store.getCreditEntry(owner, 'refund', runId))) {
    return null;
  }
  const held = Math.abs(hold.amount);
  const res = await store.applyCreditEntry({
    owner,
    type: 'refund',
    amount: held,
    refId: runId,
    metaJson: JSON.stringify({ reason, held }),
    now,
  });
  return { refunded: res.applied ? held : 0 };
}

/**
 * 成功收口（done ready / awaiting_approval）→ 按该 run 实际 token 用量结算：
 * 实际积分 = ceil(tokens / CREDIT_TOKEN_UNIT)，上限为 hold；退回 hold - actual。
 */
export async function settleRunCredits(
  store: Store,
  owner: string,
  projectId: string,
  runId: string,
  now = Date.now(),
): Promise<{ tokens: number; actual: number; refunded: number } | null> {
  if (!owner || owner === 'seed') return null;
  const hold = await store.getCreditEntry(owner, 'hold', runId);
  if (!hold) return null;
  if ((await store.getCreditEntry(owner, 'settle', runId)) || (await store.getCreditEntry(owner, 'refund', runId))) {
    return null;
  }
  const held = Math.abs(hold.amount);
  const runs = await store.listRuns({ projectId, runId, limit: 500 });
  const tokens = runs.reduce((n, r) => n + r.promptTokens + r.completionTokens, 0);
  const actual = Math.min(held, creditsForTokens(tokens));
  const refunded = held - actual;
  await store.applyCreditEntry({
    owner,
    type: 'settle',
    amount: refunded,
    refId: runId,
    metaJson: JSON.stringify({ held, actual, refunded, tokens, unit: creditTokenUnit() }),
    now,
  });
  return { tokens, actual, refunded };
}

export type RechargeFailure = 'admin_token_missing' | 'invalid_code' | 'invalid_package' | 'apply_failed';

export type RechargeResult =
  | { ok: true; balance: number; credited: number; package: CreditPackage; entry: CreditLedgerDTO }
  | { ok: false; reason: RechargeFailure };

/** Mock 充值（Phase 1）：校验 ADMIN_TOKEN 充值码 → Provider 生成订单 → 入账（recharge 流水） */
export async function rechargeAccount(
  store: Store,
  owner: string,
  packageId: string,
  code: string,
  now = Date.now(),
): Promise<RechargeResult> {
  const pkg = getCreditPackage(packageId);
  if (!pkg) return { ok: false, reason: 'invalid_package' };
  if (!isAdminTokenConfigured()) return { ok: false, reason: 'admin_token_missing' };
  const provider = getPaymentProvider();
  if (!provider.verifyRechargeCode || !provider.verifyRechargeCode(code)) {
    return { ok: false, reason: 'invalid_code' };
  }
  const order = await provider.createRecharge({
    owner,
    packageId: pkg.id,
    credits: pkg.credits,
    amountCents: pkg.priceCents,
    currency: pkg.currency,
    now,
  });
  const res = await store.applyCreditEntry({
    owner,
    type: 'recharge',
    amount: pkg.credits,
    refId: order.orderId,
    metaJson: JSON.stringify({
      packageId: pkg.id,
      credits: pkg.credits,
      amountCents: pkg.priceCents,
      currency: pkg.currency,
      provider: provider.id,
      providerRef: order.providerRef,
    }),
    now,
  });
  if (!res.ok || !res.entry) return { ok: false, reason: 'apply_failed' };
  return { ok: true, balance: res.balance, credited: pkg.credits, package: pkg, entry: res.entry };
}
