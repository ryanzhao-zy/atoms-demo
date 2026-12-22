import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TtlCache, etagFor } from './cache.ts';

test('[infra:CACHE-01] TTL 过期与 LRU 淘汰', () => {
  const cache = new TtlCache<number>({ maxEntries: 2, defaultTtlMs: 100 });
  cache.set('a', 1, 100, 0);
  cache.set('b', 2, 100, 0);
  assert.equal(cache.get('a', 50), 1);
  assert.equal(cache.get('a', 99), 1);
  assert.equal(cache.get('a', 100), undefined, '到期即失效');
  cache.set('c', 3, 0, 0); // ttl<=0 不写入
  assert.equal(cache.get('b', 50), 2);
  assert.equal(cache.stats().size, 1);

  const lru = new TtlCache<number>({ maxEntries: 2, defaultTtlMs: 100 });
  lru.set('a', 1, 100, 0);
  lru.set('b', 2, 100, 0);
  assert.equal(lru.get('a', 10), 1); // a 变为最近使用
  lru.set('c', 3, 100, 10); // 容量 2：淘汰最久未使用的 b
  assert.equal(lru.get('b', 20), undefined);
  assert.equal(lru.get('a', 20), 1);
  assert.equal(lru.get('c', 20), 3);
  assert.equal(lru.stats().evictions, 1);
});

test('[infra:CACHE-02] getOrSet 合并并发 miss（防缓存击穿）', async () => {
  const cache = new TtlCache<string>({ maxEntries: 10, defaultTtlMs: 60_000 });
  let loads = 0;
  const loader = async () => {
    loads += 1;
    await new Promise((r) => setTimeout(r, 10));
    return 'html';
  };
  const [a, b] = await Promise.all([cache.getOrSet('k', loader), cache.getOrSet('k', loader)]);
  assert.equal(a, 'html');
  assert.equal(b, 'html');
  assert.equal(loads, 1);
  assert.equal(await cache.getOrSet('k', loader), 'html');
  assert.equal(loads, 1);
  assert.equal(cache.stats().hits, 1);
});

test('[infra:CACHE-03] etag 稳定且与内容绑定', () => {
  assert.equal(etagFor('abc'), etagFor('abc'));
  assert.notEqual(etagFor('abc'), etagFor('abd'));
  assert.match(etagFor('abc'), /^"[0-9a-f]{40}"$/);
});
