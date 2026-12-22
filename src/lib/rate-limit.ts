import type { Store } from './store/types.ts';
import { dayKey } from './store/types.ts';

/**
 * 固定窗口限流（DB 计数，多实例一致）：
 *  - 每 IP 每小时 N 次（RATE_LIMIT_PER_HOUR，窗口 1h）
 *  - 全站每日上限（RATE_LIMIT_GLOBAL_DAILY，窗口 UTC 自然日）
 *
 * 计数落在 `rate_limits` 表（SQLite / Postgres 双驱动同一原子 upsert），
 * 进程重启 / 多实例部署不再丢失或各算各的；旧窗口桶由 reaper 惰性清理。
 * 如需更高吞吐可替换为 Redis（`Store.hitRateLimit` 是唯一接口边界）。
 */
const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

function numEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export type RateResult = { ok: true } | { ok: false; message: string; retryAfterSec: number };

export async function checkRateLimit(store: Store, ip: string, now = Date.now()): Promise<RateResult> {
  const perHour = numEnv('RATE_LIMIT_PER_HOUR', 30);
  const hourStart = Math.floor(now / HOUR_MS);
  const hourResetAt = (hourStart + 1) * HOUR_MS;
  const ipHit = await store.hitRateLimit(`rate:ip:${ip}:${hourStart}`, hourResetAt, now);
  if (ipHit.count > perHour) {
    return {
      ok: false,
      message: `操作太频繁了，每小时最多生成 ${perHour} 次，请稍后再试。`,
      retryAfterSec: Math.max(1, Math.ceil((ipHit.resetAt - now) / 1000)),
    };
  }

  const globalLimit = numEnv('RATE_LIMIT_GLOBAL_DAILY', 400);
  const day = dayKey(now);
  const dayResetAt = Date.parse(`${day}T00:00:00.000Z`) + DAY_MS;
  const globalHit = await store.hitRateLimit(`rate:global:${day}`, dayResetAt, now);
  if (globalHit.count > globalLimit) {
    return {
      ok: false,
      message: '今日全站生成额度已用完，请明天再试，或先体验下方示例应用。',
      retryAfterSec: Math.max(1, Math.ceil((globalHit.resetAt - now) / 1000)),
    };
  }

  return { ok: true };
}
