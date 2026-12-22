/**
 * Web 性能调试可用性门控（与参考工程 LAB_DEBUG_AVAILABLE 同口径）：
 * 开发环境始终可用；生产构建默认关闭，需要显式 `NEXT_PUBLIC_NUCLEUS_PERF=1`（构建期内联）。
 */
export const PERF_CONSOLE_AVAILABLE =
  process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_NUCLEUS_PERF === '1';
