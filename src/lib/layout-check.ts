/**
 * 布局几何判定（纯函数，无 DOM）：把浏览器探针采到的矩形数据换算成确定性 VerifyIssue。
 * 探针只负责「量」，判定口径全部集中在这里，便于单测与双端（工作台 / eval）复用。
 *
 * 设计边界（与 CLAUDE.md「只用确定性信号」一致）：
 * - 只报「明显坏了」的几何缺陷，不评价好看与否；
 * - blocker 只给高置信度模式（叠层元素与底层网格边缘错位、文档横向溢出、可见控件跑到视口外）；
 * - 同排等宽元素间距不均这类容易误报的模式只给 warning（进 runs / 修复卡，不触发自愈）。
 */
import type { VerifyIssue } from './types.ts';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GridSample {
  /** 该网格的 column-gap（px） */
  gap: number;
  /** 网格直接子元素的矩形 */
  items: Rect[];
}

export interface ControlSample extends Rect {
  /** 是否落在视口内 */
  visible: boolean;
}

export interface LayoutGeometry {
  viewport: { w: number; h: number };
  scroll: { w: number; h: number };
  grids: GridSample[];
  /** position:absolute 的元素矩形（滑块的典型实现） */
  overlays: Rect[];
  controls: ControlSample[];
}

const ALIGN_TOLERANCE_PX = 6;
const PITCH_TOLERANCE_PX = 6;
/** 溢出一律允许 2px 的四舍五入误差 */
const OVERFLOW_TOLERANCE_PX = 2;

function near(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= tol;
}

/** 按 y 分行（同排） */
function groupRows(items: Rect[]): Rect[][] {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: Rect[][] = [];
  for (const it of sorted) {
    const row = rows[rows.length - 1];
    if (row && near(row[0]!.y, it.y, Math.max(4, row[0]!.h * 0.35))) row.push(it);
    else rows.push([it]);
  }
  return rows;
}

/** 一组元素是否「等宽等高的阵列」：数量 ≥4 且尺寸基本一致 */
function uniformBlock(items: Rect[]): { w: number; h: number } | null {
  if (items.length < 4) return null;
  const w = items[0]!.w;
  const h = items[0]!.h;
  if (w < 12 || h < 12) return null;
  for (const it of items) {
    if (!near(it.w, w, 2) || !near(it.h, h, 2)) return null;
  }
  return { w, h };
}

/**
 * 核心判定：叠层（如 2048 的滑块）是否与底层网格逐格对齐。
 * 典型 bug：位移写成 `translate(col * 100%)`，100% 是自身宽度（一格宽），漏了列间距 gap
 * → 每往右 / 往下走一格就少一个 gap，边缘错位随下标线性放大。
 */
function checkGridOverlayAlign(grids: GridSample[], overlays: Rect[]): VerifyIssue[] {
  const issues: VerifyIssue[] = [];
  for (const grid of grids) {
    const cell = uniformBlock(grid.items);
    if (!cell) continue;
    const rows = groupRows(grid.items);
    if (rows.length < 2 || rows[0]!.length < 2) continue;

    const matches = overlays.filter((o) => near(o.w, cell.w, cell.w * 0.12) && near(o.h, cell.h, cell.h * 0.12));
    if (matches.length < 2) continue;

    let worst = 0;
    let worstSample: { dx: number; dy: number } | null = null;
    let hitCount = 0;
    for (const o of matches) {
      const cx = o.x + o.w / 2;
      const cy = o.y + o.h / 2;
      let best: Rect | null = null;
      let bestD = Infinity;
      for (const it of grid.items) {
        const d = Math.hypot(it.x + it.w / 2 - cx, it.y + it.h / 2 - cy);
        if (d < bestD) {
          bestD = d;
          best = it;
        }
      }
      if (!best) continue;
      // 只和「真的重叠了一格」的背景格比边缘：中心距小于半格才算同一格
      if (bestD > Math.max(cell.w, cell.h) * 0.75) continue;
      const dx = Math.abs(o.x - best.x);
      const dy = Math.abs(o.y - best.y);
      const off = Math.max(dx, dy);
      if (off > ALIGN_TOLERANCE_PX) hitCount += 1;
      if (off > worst) {
        worst = off;
        worstSample = { dx, dy };
      }
    }
    if (hitCount < 2 || !worstSample) continue;

    // 偏移大到几乎不在同一格时，多半是我们认错了背景格，宁可不报
    const limit = Math.round(Math.min(cell.w, cell.h) * 0.7);
    if (worst < ALIGN_TOLERANCE_PX || worst > limit) continue;

    issues.push({
      code: 'LAYOUT_MISALIGNED',
      severity: 'blocker',
      message: `叠层元素与网格背景错位最大 ${Math.round(worst)}px（X ${Math.round(worstSample.dx)}px / Y ${Math.round(
        worstSample.dy,
      )}px，共 ${hitCount} 个元素未对齐；网格列间距 ${Math.round(grid.gap)}px）`,
      detail: `对齐的元素尺寸 ${Math.round(cell.w)}×${Math.round(cell.h)}px，网格项 ${grid.items.length} 个`,
    });
  }
  return issues;
}

/** 同排等宽元素间距不均（只给 warning：容易与 space-between / 手工留白混淆） */
function checkRowPitch(grids: GridSample[]): VerifyIssue[] {
  const issues: VerifyIssue[] = [];
  for (const grid of grids) {
    const cell = uniformBlock(grid.items);
    if (!cell) continue;
    for (const row of groupRows(grid.items)) {
      if (row.length < 3) continue;
      const sorted = [...row].sort((a, b) => a.x - b.x);
      const pitches: number[] = [];
      for (let i = 1; i < sorted.length; i++) pitches.push(sorted[i]!.x - sorted[i - 1]!.x);
      const min = Math.min(...pitches);
      const max = Math.max(...pitches);
      if (max - min > PITCH_TOLERANCE_PX) {
        issues.push({
          code: 'LAYOUT_IRREGULAR_SPACING',
          severity: 'warning',
          message: `同一行等宽元素间距不一致（${Math.round(min)}px ~ ${Math.round(max)}px）`,
        });
        break; // 每个网格只报一次
      }
    }
  }
  return issues;
}

/**
 * 在浏览器文档里采集布局几何（供 eval 的 Playwright 页面直接 evaluate 使用；
 * 预览 iframe 用的是 bridge 里的 ES5 版本，两者产出的结构与此一致，判定共用 analyzeLayout）。
 * 必须是自包含函数：Playwright 会把它序列化到页面上下文执行。
 */
export function sampleLayoutGeometry(): LayoutGeometry {
  const de = document.documentElement;
  const vw = window.innerWidth || de.clientWidth || 0;
  const vh = window.innerHeight || de.clientHeight || 0;
  const sw = Math.max(de.scrollWidth || 0, vw);
  const sh = Math.max(de.scrollHeight || 0, vh);
  const out: LayoutGeometry = {
    viewport: { w: vw, h: vh },
    scroll: { w: sw, h: sh },
    grids: [],
    overlays: [],
    controls: [],
  };
  const shown = (cs: CSSStyleDeclaration) => cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
  const all = Array.from(de.querySelectorAll('*')).slice(0, 600);
  for (const el of all) {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (cs.display === 'grid' && out.grids.length < 8) {
      const gapRaw = cs.columnGap && cs.columnGap !== 'normal' ? cs.columnGap : cs.gap;
      const gap = parseFloat(gapRaw || '0') || 0;
      const items = Array.from(el.children)
        .map((kid) => kid.getBoundingClientRect())
        .filter((kr) => kr.width > 8 && kr.height > 8)
        .slice(0, 24)
        .map((kr) => ({
          x: Math.round(kr.left),
          y: Math.round(kr.top),
          w: Math.round(kr.width),
          h: Math.round(kr.height),
        }));
      if (items.length >= 4) out.grids.push({ gap, items });
    }
    if (cs.position === 'absolute' && r.width > 10 && r.height > 10 && shown(cs) && out.overlays.length < 48) {
      out.overlays.push({
        x: Math.round(r.left),
        y: Math.round(r.top),
        w: Math.round(r.width),
        h: Math.round(r.height),
      });
    }
    const tag = el.tagName;
    const inputType = tag === 'INPUT' ? (el as HTMLInputElement).type : '';
    const isControl =
      tag === 'BUTTON' ||
      tag === 'SELECT' ||
      tag === 'TEXTAREA' ||
      (tag === 'INPUT' && inputType !== 'hidden' && inputType !== 'file');
    if (isControl && shown(cs) && out.controls.length < 48) {
      const reachable = r.right > 0 && r.bottom > 0 && r.left < sw && r.top < sh && r.width >= 4 && r.height >= 4;
      out.controls.push({
        x: Math.round(r.left),
        y: Math.round(r.top),
        w: Math.round(r.width),
        h: Math.round(r.height),
        visible: reachable,
      });
    }
  }
  return out;
}

/**
 * 把浏览器探针的几何采样换算成布局缺陷清单。
 * @param g 探针采样（视口 / 文档尺寸 / 网格 / 叠层 / 控件矩形）
 */
export function analyzeLayout(g: LayoutGeometry): VerifyIssue[] {
  const issues: VerifyIssue[] = [];
  const vw = g.viewport?.w ?? 0;
  const vh = g.viewport?.h ?? 0;
  if (!vw || !vh) return issues;

  if ((g.scroll?.w ?? 0) > vw + OVERFLOW_TOLERANCE_PX) {
    issues.push({
      code: 'LAYOUT_OVERFLOW',
      severity: 'blocker',
      message: `页面横向溢出 ${Math.round(g.scroll.w - vw)}px（内容 ${Math.round(g.scroll.w)}px > 视口 ${Math.round(vw)}px）`,
    });
  }

  issues.push(...checkGridOverlayAlign(g.grids ?? [], g.overlays ?? []));
  issues.push(...checkRowPitch(g.grids ?? []));

  const offscreen = (g.controls ?? []).filter((c) => c.visible === false);
  if (offscreen.length > 0) {
    const first = offscreen[0]!;
    issues.push({
      code: 'CONTROL_OFFSCREEN',
      severity: 'blocker',
      message: `${offscreen.length} 个交互控件不在可视区域内（如 ${Math.round(first.w)}×${Math.round(first.h)}px 的按钮 / 输入框）`,
    });
  }

  return issues;
}
