/**
 * 极简限流：每 IP 每小时 N 次 + 全站每日上限。
 * 进程内内存实现（单机/自托管足够）；serverless 多实例部署时应换成 DB / Redis 计数（见 README 取舍）。
 */
interface Bucket {
  count: number;
  resetAt: number;
}

interface RateStore {
  byIp: Map<string, Bucket>;
  day: string;
  dayCount: number;
}

const g = globalThis as unknown as { __nucleusRate?: RateStore };

function store(): RateStore {
  if (!g.__nucleusRate) {
    g.__nucleusRate = { byIp: new Map(), day: todayKey(), dayCount: 0 };
  }
  return g.__nucleusRate;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function numEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export type RateResult = { ok: true } | { ok: false; message: string };

export function checkRateLimit(ip: string, now = Date.now()): RateResult {
  const s = store();
  const day = todayKey();
  if (s.day !== day) {
    s.day = day;
    s.dayCount = 0;
  }
  const globalLimit = numEnv('RATE_LIMIT_GLOBAL_DAILY', 400);
  if (s.dayCount >= globalLimit) {
    return { ok: false, message: '今日全站生成额度已用完，请明天再试，或先体验下方示例应用。' };
  }
  const perHour = numEnv('RATE_LIMIT_PER_HOUR', 30);
  const bucket = s.byIp.get(ip);
  if (bucket && bucket.resetAt > now) {
    if (bucket.count >= perHour) {
      return { ok: false, message: `操作太频繁了，每小时最多生成 ${perHour} 次，请稍后再试。` };
    }
    bucket.count += 1;
  } else {
    s.byIp.set(ip, { count: 1, resetAt: now + 3600_000 });
  }
  s.dayCount += 1;
  // 防止 Map 无限增长
  if (s.byIp.size > 5000) {
    for (const [key, b] of s.byIp) {
      if (b.resetAt <= now) s.byIp.delete(key);
    }
  }
  return { ok: true };
}
