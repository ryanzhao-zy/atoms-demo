let lastBurstAt = 0;

/**
 * 发布瞬间的轻量一次性粒子微反馈（Q4 已定方案）。
 * - 12–16 颗品牌色粒子，从 (x, y) 向外 40–64px，600ms，WAAPI 只动 transform / opacity；
 * - fixed 覆盖层 pointer-events:none，不参与布局（CLS = 0）；
 * - prefers-reduced-motion / 低端设备（核心 < 4 或内存 < 4GB）/ 标签页隐藏时不渲染；
 * - 零依赖、约 60 行；结束自动移除节点。
 */
export function sparkBurst(x: number, y: number, count = 14): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (document.visibilityState === 'hidden') return;
  const reduce =
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) return;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 8;
  const memory = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 8;
  if (cores < 4 || memory < 4) return;
  // 同一时刻只允许一簇粒子，避免连续点击叠加
  const now = Date.now();
  if (now - lastBurstAt < 450) return;
  lastBurstAt = now;
  if (typeof Element === 'undefined' || typeof (Element.prototype as { animate?: unknown }).animate !== 'function') {
    return;
  }

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:60;overflow:visible;';
  document.body.appendChild(host);

  const colors = ['#8b6cff', '#22d3ee', '#a78bfa', '#f2f2f5'];
  const total = Math.max(8, Math.min(18, Math.round(count)));
  for (let i = 0; i < total; i++) {
    const dot = document.createElement('span');
    const size = 4 + Math.random() * 3;
    dot.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:${size}px;height:${size}px;margin-left:${-size / 2}px;margin-top:${-size / 2}px;border-radius:9999px;background:${colors[i % colors.length]};opacity:0;will-change:transform,opacity;`;
    host.appendChild(dot);
    const angle = (Math.PI * 2 * i) / total + (Math.random() - 0.5) * 0.5;
    const dist = 40 + Math.random() * 24;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist;
    dot.animate(
      [
        { transform: 'translate(0, 0) scale(1)', opacity: 1 },
        { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(0.2)`, opacity: 0 },
      ],
      { duration: 600, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
    );
  }
  window.setTimeout(() => {
    host.remove();
  }, 700);
}
