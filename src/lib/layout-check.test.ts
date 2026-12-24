import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeLayout, type LayoutGeometry, type Rect } from './layout-check.ts';

const CELL = 75;
const GAP = 12;
const PITCH = CELL + GAP;

/** 4×4 背景网格（grid 布局，天然带 gap，所以格子是对齐的） */
function boardCells(): Rect[] {
  const items: Rect[] = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) items.push({ x: c * PITCH, y: r * PITCH, w: CELL, h: CELL });
  return items;
}

/** 滑块位移漏算 gap：translate(col*100%) → 每格少一个 gap，偏移随下标线性放大 */
function driftingTiles(): Rect[] {
  const tiles: Rect[] = [];
  for (const [r, c] of [
    [0, 1],
    [0, 3],
    [1, 2],
    [3, 3],
  ] as const) {
    tiles.push({ x: c * CELL, y: r * CELL, w: CELL, h: CELL });
  }
  return tiles;
}

function base(overrides: Partial<LayoutGeometry> = {}): LayoutGeometry {
  return {
    viewport: { w: 390, h: 844 },
    scroll: { w: 390, h: 900 },
    grids: [],
    overlays: [],
    controls: [],
    ...overrides,
  };
}

const codes = (issues: ReturnType<typeof analyzeLayout>) => issues.map((i) => `${i.severity}:${i.code}`);

test('analyzeLayout: 叠层位移漏算 gap 时报 LAYOUT_MISALIGNED（blocker）', () => {
  const issues = analyzeLayout(base({ grids: [{ gap: GAP, items: boardCells() }], overlays: driftingTiles() }));
  assert.ok(codes(issues).includes('blocker:LAYOUT_MISALIGNED'), JSON.stringify(codes(issues)));
  const mis = issues.find((i) => i.code === 'LAYOUT_MISALIGNED')!;
  assert.match(mis.message, /错位最大 36px/);
  assert.match(mis.message, /网格列间距 12px/);
});

test('analyzeLayout: 叠层与网格逐格对齐时不报布局问题', () => {
  const aligned = boardCells().slice(0, 4);
  const issues = analyzeLayout(base({ grids: [{ gap: GAP, items: boardCells() }], overlays: aligned }));
  assert.deepEqual(issues, []);
});

test('analyzeLayout: 文档横向溢出报 LAYOUT_OVERFLOW（blocker）', () => {
  const issues = analyzeLayout(base({ scroll: { w: 470, h: 900 } }));
  assert.deepEqual(codes(issues), ['blocker:LAYOUT_OVERFLOW']);
  assert.match(issues[0]!.message, /80px/);
});

test('analyzeLayout: 2px 以内的溢出噪声不报', () => {
  assert.deepEqual(analyzeLayout(base({ scroll: { w: 392, h: 900 } })), []);
});

test('analyzeLayout: 可见控件跑到视口外报 CONTROL_OFFSCREEN（blocker）', () => {
  const issues = analyzeLayout(
    base({
      controls: [
        { x: 20, y: 20, w: 80, h: 32, visible: true },
        { x: 500, y: 20, w: 80, h: 32, visible: false },
      ],
    }),
  );
  assert.ok(codes(issues).includes('blocker:CONTROL_OFFSCREEN'), JSON.stringify(codes(issues)));
});

test('analyzeLayout: 同行等宽元素间距不均只给 warning，不触发自愈', () => {
  const uneven: Rect[] = [
    { x: 0, y: 0, w: 60, h: 60 },
    { x: 70, y: 0, w: 60, h: 60 },
    { x: 150, y: 0, w: 60, h: 60 },
    { x: 0, y: 80, w: 60, h: 60 },
    { x: 90, y: 80, w: 60, h: 60 },
    { x: 150, y: 80, w: 60, h: 60 },
  ];
  const issues = analyzeLayout(base({ grids: [{ gap: 10, items: uneven }] }));
  assert.deepEqual(codes(issues), ['warning:LAYOUT_IRREGULAR_SPACING']);
});

test('analyzeLayout: 尺寸与格子差异大的叠层（徽标 / 角标）不误判为错位', () => {
  const badges: Rect[] = [
    { x: 4, y: 4, w: 18, h: 18 },
    { x: 91, y: 4, w: 18, h: 18 },
  ];
  assert.deepEqual(analyzeLayout(base({ grids: [{ gap: GAP, items: boardCells() }], overlays: badges })), []);
});

test('analyzeLayout: 非网格（元素尺寸不一）不参与对齐判定', () => {
  const mixed: Rect[] = [
    { x: 0, y: 0, w: 120, h: 40 },
    { x: 130, y: 0, w: 60, h: 40 },
    { x: 0, y: 50, w: 40, h: 90 },
    { x: 50, y: 50, w: 140, h: 90 },
  ];
  const overlays: Rect[] = [
    { x: 10, y: 10, w: 100, h: 30 },
    { x: 20, y: 20, w: 100, h: 30 },
  ];
  assert.deepEqual(analyzeLayout(base({ grids: [{ gap: 10, items: mixed }], overlays })), []);
});

test('analyzeLayout: 采样缺视口尺寸时直接返回空（探针未就绪不误报）', () => {
  assert.deepEqual(analyzeLayout({ ...base(), viewport: { w: 0, h: 0 } }), []);
});

test('issueFixHints: 布局 blocker 带可执行修复指引（含 gap 位移写法）', async () => {
  const { issueFixHints } = await import('./verify.ts');
  const hints = issueFixHints([
    { code: 'LAYOUT_MISALIGNED', severity: 'blocker', message: '错位 36px' },
    { code: 'LAYOUT_OVERFLOW', severity: 'blocker', message: '溢出 80px' },
    { code: 'CONTROL_OFFSCREEN', severity: 'blocker', message: '控件不可达' },
    { code: 'LAYOUT_IRREGULAR_SPACING', severity: 'warning', message: '间距不一致' },
  ]);
  assert.match(hints, /LAYOUT_MISALIGNED/);
  assert.match(hints, /100% \+ var\(--gap\)/);
  assert.match(hints, /max-width:100%/);
  assert.match(hints, /CONTROL_OFFSCREEN/);
  // warning 不产出指引
  assert.ok(!hints.includes('LAYOUT_IRREGULAR_SPACING'));
});
