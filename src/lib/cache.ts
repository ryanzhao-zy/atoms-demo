import { createHash } from 'node:crypto';

/**
 * 进程内 TTL + LRU 缓存（只缓存可重建 / 不可变的读视图）。
 * 约定（见 agent-architecture §7.1）：权威状态（projects/plans/versions 元数据、授权、配额、任务队列）
 * 一律回表不走缓存；当前仅缓存不可变的版本 HTML 渲染结果（`/api/versions/:id/raw`）。
 */
export interface TtlCacheOptions {
  maxEntries?: number;
  defaultTtlMs?: number;
}

interface Entry<T> {
  value: T;
  expiresAt: number;
}

export class TtlCache<T> {
  private map = new Map<string, Entry<T>>();
  private inflight = new Map<string, Promise<T>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(opts: TtlCacheOptions = {}) {
    this.maxEntries = Math.max(1, opts.maxEntries ?? 200);
    this.defaultTtlMs = Math.max(1, opts.defaultTtlMs ?? 60_000);
  }

  get(key: string, now = Date.now()): T | undefined {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (entry.expiresAt <= now) {
      this.map.delete(key);
      this.misses += 1;
      return undefined;
    }
    // LRU：命中后移到队尾
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  set(key: string, value: T, ttlMs?: number, now = Date.now()): void {
    const ttl = ttlMs ?? this.defaultTtlMs;
    if (ttl <= 0) return;
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { value, expiresAt: now + ttl });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.map.delete(oldest);
      this.evictions += 1;
    }
  }

  delete(key: string): boolean {
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
    this.inflight.clear();
  }

  /** 并发 miss 合并：同 key 同时只执行一次 loader（避免缓存击穿） */
  async getOrSet(key: string, loader: () => Promise<T>, ttlMs?: number): Promise<T> {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const running = this.inflight.get(key);
    if (running) return running;
    const p = loader()
      .then((value) => {
        this.set(key, value, ttlMs);
        this.inflight.delete(key);
        return value;
      })
      .catch((err) => {
        this.inflight.delete(key);
        throw err;
      });
    this.inflight.set(key, p);
    return p;
  }

  stats(): { size: number; hits: number; misses: number; evictions: number; inflight: number } {
    return {
      size: this.map.size,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      inflight: this.inflight.size,
    };
  }
}

const g = globalThis as unknown as { __nucleusVersionRawCache?: TtlCache<string> };

/** 不可变版本 HTML 渲染缓存（key: versionId:bridge:perf） */
export function getVersionRawCache(): TtlCache<string> {
  if (!g.__nucleusVersionRawCache) {
    const ttl = Number(process.env.CACHE_TTL_MS) || 30 * 60_000;
    const maxEntries = Number(process.env.CACHE_MAX_ENTRIES) || 100;
    g.__nucleusVersionRawCache = new TtlCache<string>({ maxEntries, defaultTtlMs: ttl });
  }
  return g.__nucleusVersionRawCache;
}

export function etagFor(content: string): string {
  return `"${createHash('sha1').update(content).digest('hex')}"`;
}
