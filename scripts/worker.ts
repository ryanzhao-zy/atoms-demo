/**
 * 独立 worker 进程（与 Web 服务分离部署 / 多副本水平扩展）：
 *   pnpm worker            # 读 .env.local / .env；与 Web 共用同一 DATABASE_URL 或 DATABASE_PATH
 * 环境变量：
 *   WORKER_CONCURRENCY     并发 worker 循环数（默认 1）
 *   WORKER_POLL_MS         空闲轮询间隔（默认 100ms）
 *   WORKER_LEASE_MS        任务租约（默认 5 分钟，租约过期由其他 worker 重新领取）
 *   WORKER_HEARTBEAT_MS    心跳续租 / 感知取消间隔（默认 5s）
 * 注意：部署独立 worker 时，Web 侧应设置 INLINE_WORKER_DISABLED=1 避免重复消费（重复消费也安全：DB 原子 claim）。
 */
import fs from 'node:fs';
import path from 'node:path';

function loadEnvFile(file: string): void {
  try {
    if (fs.existsSync(file) && typeof process.loadEnvFile === 'function') process.loadEnvFile(file);
  } catch {
    /* ignore */
  }
}

loadEnvFile(path.join(process.cwd(), '.env.local'));
loadEnvFile(path.join(process.cwd(), '.env'));

async function main() {
  const { getStore } = await import('../src/lib/store/index.ts');
  const { getProvider } = await import('../src/lib/llm/models.ts');
  const { startWorkerLoop } = await import('../src/lib/jobs/worker.ts');
  const store = getStore();
  const provider = getProvider().provider;
  const concurrency = Math.max(1, Number(process.env.WORKER_CONCURRENCY) || 1);
  const loops = Array.from({ length: concurrency }, () => startWorkerLoop({ store, provider }));
  console.log(`[worker] started · concurrency=${concurrency} · workers=${loops.map((l) => l.workerId).join(', ')}`);
  const shutdown = async () => {
    await Promise.all(loops.map((l) => l.stop()));
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[worker] failed:', err?.message || err);
  process.exit(1);
});
