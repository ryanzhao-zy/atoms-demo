import { NextRequest } from 'next/server';
import { getStore } from '@/lib/store';
import { resolveOwner } from '@/lib/owner';
import { CREDIT_PACKAGES, creditTokenUnit } from '@/lib/billing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parseMeta(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as unknown;
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 当前 owner 的钱包余额、充值套餐与积分流水（按匿名 owner cookie 隔离） */
export async function GET(request: NextRequest) {
  const store = getStore();
  const resolved = resolveOwner(request);
  const owner = resolved.owner;
  const [balance, ledger] = await Promise.all([store.getCreditBalance(owner), store.listCreditLedger(owner, 50)]);
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  if (resolved.setCookie) headers['Set-Cookie'] = resolved.setCookie;
  return Response.json(
    {
      balance,
      tokenUnit: creditTokenUnit(),
      packages: CREDIT_PACKAGES,
      ledger: ledger.map((e) => ({ ...e, meta: parseMeta(e.metaJson) })),
    },
    { headers },
  );
}
