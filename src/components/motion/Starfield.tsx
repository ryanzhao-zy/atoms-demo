'use client';

import { useEffect, useRef } from 'react';
import { cn } from '@/lib/client-utils';
import { useLowEndDevice } from './useLowEndDevice';
import { useReducedMotion } from './useReducedMotion';

interface Star {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  depth: number;
  phase: number;
  twinkle: number;
}

/**
 * 2D Canvas 星尘氛围层（参考 ai3d-lab-demo / snapmaker-lab-web 的 StardustField）。
 * 只画白色小点：深度分层（近亮大 / 远暗小）、缓慢漂移 + 呼吸闪烁。
 * - dpr 上限 2；ResizeObserver 自适应；标签页隐藏暂停；
 * - prefers-reduced-motion 只画一帧静止星尘；
 * - 低端设备粒子数 ÷ 3。
 */
export function Starfield({
  className,
  count = 140,
  opacity = 0.5,
  speed = 1,
  maxSize = 2.2,
  color = '#ffffff',
}: {
  className?: string;
  count?: number;
  opacity?: number;
  speed?: number;
  maxSize?: number;
  color?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const lowEnd = useLowEndDevice();
  const effectiveCount = lowEnd ? Math.max(12, Math.ceil(count / 3)) : count;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
    let width = 0;
    let height = 0;
    let raf = 0;
    let last = 0;
    let lastPaint = 0;

    const stars: Star[] = Array.from({ length: effectiveCount }, () => {
      const depth = Math.random();
      const parallax = 0.5 + depth;
      return {
        x: Math.random(),
        y: Math.random(),
        vx: (Math.random() - 0.5) * 0.02 * speed * parallax,
        vy: (Math.random() - 0.5) * 0.02 * speed * parallax,
        r: maxSize * (0.25 + depth * 0.75),
        depth,
        phase: Math.random() * Math.PI * 2,
        twinkle: 0.6 + Math.random() * 0.8,
      };
    });

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const paint = (t: number, dt: number) => {
      ctx.clearRect(0, 0, width, height);
      for (const s of stars) {
        if (dt > 0) {
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          if (s.x < -0.02) s.x = 1.02;
          else if (s.x > 1.02) s.x = -0.02;
          if (s.y < -0.02) s.y = 1.02;
          else if (s.y > 1.02) s.y = -0.02;
        }
        const breathe = 0.7 + 0.3 * Math.sin(t * 0.001 * s.twinkle + s.phase);
        ctx.globalAlpha = Math.max(0, Math.min(1, opacity * (0.25 + s.depth * 0.75) * breathe));
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(s.x * width, s.y * height, s.r * (0.8 + 0.4 * s.depth), 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const stop = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const start = () => {
      if (reduced || raf || document.visibilityState === 'hidden') return;
      last = performance.now();
      const tick = (t: number) => {
        const dt = Math.min(0.05, (t - last) / 1000);
        last = t;
        // 30fps 节流：氛围层不需要 60fps，给主线程留余量
        if (t - lastPaint >= 33) {
          lastPaint = t;
          paint(t, dt);
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };

    resize();
    paint(0, 0);
    if (reduced) {
      // reduced-motion：只画一帧静止星尘
    } else {
      start();
    }

    const onResize = () => {
      resize();
      paint(performance.now(), 0);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop();
      else start();
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    const ro = new ResizeObserver(onResize);
    ro.observe(canvas);

    return () => {
      stop();
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      ro.disconnect();
    };
  }, [effectiveCount, maxSize, opacity, color, reduced, speed]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      data-testid="starfield"
      data-reduced={reduced ? 'true' : 'false'}
      className={cn('pointer-events-none', className)}
    />
  );
}
