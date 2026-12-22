import { randomUUID, timingSafeEqual } from 'node:crypto';

/**
 * 支付 Provider 抽象（Phase 1 = Mock；Phase 2 可接 Stripe Checkout / Subscription + Webhook）。
 * - Mock：把 ADMIN_TOKEN 当作充值码（timingSafeEqual 校验）；校验通过即视为支付成功，生成 mock order/ref。
 * - Stripe 适配器预留：实现同一个 PaymentProvider 接口（createRecharge 返回 Checkout Session / PaymentIntent ref），
 *   并在 Webhook 回调中调用同一套 `rechargeAccount` / `applyCreditEntry` 入账逻辑。
 */
export interface RechargeOrderRequest {
  owner: string;
  packageId: string;
  credits: number;
  amountCents: number;
  currency: string;
  now: number;
}

export interface RechargeOrderResult {
  orderId: string;
  providerRef: string;
}

export interface PaymentProvider {
  id: string;
  /** Mock provider：校验充值码；真实支付 provider 不走充值码，可省略此方法 */
  verifyRechargeCode?(code: string): boolean;
  createRecharge(req: RechargeOrderRequest): Promise<RechargeOrderResult>;
}

export function isAdminTokenConfigured(): boolean {
  return Boolean((process.env.ADMIN_TOKEN || '').trim());
}

/** 常量时间比较充值码与 ADMIN_TOKEN；未配置 ADMIN_TOKEN 时恒为 false */
export function verifyAdminCode(code: string): boolean {
  const expected = (process.env.ADMIN_TOKEN || '').trim();
  if (!expected || !code) return false;
  const a = Buffer.from(code, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export class MockPaymentProvider implements PaymentProvider {
  readonly id = 'mock';

  verifyRechargeCode(code: string): boolean {
    return verifyAdminCode(code);
  }

  async createRecharge(req: RechargeOrderRequest): Promise<RechargeOrderResult> {
    const orderId = `recharge:${req.owner.slice(0, 8)}:${randomUUID()}`;
    return { orderId, providerRef: `mock:${req.packageId}:${randomUUID().slice(0, 8)}` };
  }
}

export function getPaymentProvider(): PaymentProvider {
  return new MockPaymentProvider();
}
