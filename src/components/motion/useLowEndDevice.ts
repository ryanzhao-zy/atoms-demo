'use client';

import { useSyncExternalStore } from 'react';

let cached: boolean | null = null;

function detect(): boolean {
  if (cached != null) return cached;
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 8;
  const memory = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 8;
  cached = cores < 4 || memory < 4;
  return cached;
}

/** 低端设备启发式（核心数 < 4 或设备内存 < 4GB）：降低粒子数量 / 关闭一次性粒子 */
export function useLowEndDevice(): boolean {
  return useSyncExternalStore(
    () => () => {},
    detect,
    () => false,
  );
}

export function isLowEndDevice(): boolean {
  return detect();
}
