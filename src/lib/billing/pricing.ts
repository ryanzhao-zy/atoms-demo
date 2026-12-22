/**
 * 商业化 Phase 1：积分定价模型
 *  - 计量：按 run 实际 token 用量结算（1 积分 = CREDIT_TOKEN_UNIT tokens，默认 1000），
 *    结算上限为开始时冻结的 hold 预估（预估不足不会产生负余额）。
 *  - hold 预估按「一次用户动作」覆盖其后续全部阶段：
 *    review 规划（triage/plan/blueprint）、fast（规划+构建+探测）、build / edit / heal（含随后的探测与自动自愈）。
 *  - 所有数值可由环境变量覆盖，便于运营调价而不改代码。
 */
export interface CreditPackage {
  id: string;
  name: string;
  credits: number;
  priceCents: number;
  currency: string;
  description: string;
}

export const CREDIT_PACKAGES: CreditPackage[] = [
  {
    id: 'starter',
    name: '入门包',
    credits: 100,
    priceCents: 990,
    currency: 'CNY',
    description: '100 积分 · 约 10 万 tokens',
  },
  {
    id: 'standard',
    name: '标准包',
    credits: 500,
    priceCents: 3990,
    currency: 'CNY',
    description: '500 积分 · 约 50 万 tokens',
  },
  {
    id: 'pro',
    name: '专业包',
    credits: 1200,
    priceCents: 7990,
    currency: 'CNY',
    description: '1200 积分 · 约 120 万 tokens',
  },
];

export type BillingJobKind = 'planning' | 'build' | 'replan' | 'edit' | 'probe' | 'heal';

export function getCreditPackage(id: string): CreditPackage | null {
  return CREDIT_PACKAGES.find((p) => p.id === id) ?? null;
}

function envPositive(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function creditTokenUnit(): number {
  return envPositive('CREDIT_TOKEN_UNIT', 1000);
}

export function creditsForTokens(tokens: number, unit = creditTokenUnit()): number {
  if (!Number.isFinite(tokens) || tokens <= 0) return 0;
  return Math.ceil(tokens / Math.max(1, unit));
}

export function estimateCredits(kind: BillingJobKind, opts: { fast?: boolean } = {}): number {
  switch (kind) {
    case 'planning':
      return opts.fast ? envPositive('CREDIT_HOLD_FAST', 32) : envPositive('CREDIT_HOLD_PLANNING', 8);
    case 'replan':
      return envPositive('CREDIT_HOLD_PLANNING', 8);
    case 'build':
      return envPositive('CREDIT_HOLD_BUILD', 24);
    case 'edit':
      return envPositive('CREDIT_HOLD_EDIT', 16);
    case 'probe':
      return envPositive('CREDIT_HOLD_PROBE', 8);
    case 'heal':
      return envPositive('CREDIT_HOLD_HEAL', 16);
    default:
      return envPositive('CREDIT_HOLD_PLANNING', 8);
  }
}
