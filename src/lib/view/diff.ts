/**
 * 行级文本 diff（LCS）：供版本对比与 Healer 修复明细复用。
 * 纯函数、无 DOM，Node 单测可覆盖。
 */

export type DiffOpType = 'same' | 'add' | 'del';

export interface DiffOp {
  type: DiffOpType;
  text: string;
  /** 1-based 旧文件行号；add 行为 null */
  oldLine: number | null;
  /** 1-based 新文件行号；del 行为 null */
  newLine: number | null;
}

export interface LineDiff {
  ops: DiffOp[];
  added: number;
  removed: number;
  unchanged: number;
  truncated: boolean;
}

const MAX_DP_CELLS = 600_000;

type RawOp = { type: DiffOpType; text: string };

function lcsOps(a: string[], b: string[]): RawOp[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((text) => ({ type: 'add' as const, text }));
  if (m === 0) return a.map((text) => ({ type: 'del' as const, text }));
  if (n * m > MAX_DP_CELLS) {
    return [...a.map((text) => ({ type: 'del' as const, text })), ...b.map((text) => ({ type: 'add' as const, text }))];
  }
  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * width + j] =
        a[i] === b[j]
          ? 1 + (dp[(i + 1) * width + (j + 1)] ?? 0)
          : Math.max(dp[(i + 1) * width + j] ?? 0, dp[i * width + (j + 1)] ?? 0);
    }
  }
  const ops: RawOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: 'same', text: a[i] as string });
      i++;
      j++;
    } else if ((dp[(i + 1) * width + j] ?? 0) >= (dp[i * width + (j + 1)] ?? 0)) {
      ops.push({ type: 'del', text: a[i] as string });
      i++;
    } else {
      ops.push({ type: 'add', text: b[j] as string });
      j++;
    }
  }
  while (i < n) {
    ops.push({ type: 'del', text: a[i] as string });
    i++;
  }
  while (j < m) {
    ops.push({ type: 'add', text: b[j] as string });
    j++;
  }
  return ops;
}

export function computeLineDiff(before: string, after: string, maxOps = 900): LineDiff {
  const a = before.split('\n');
  const b = after.split('\n');

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const raw: RawOp[] = [
    ...a.slice(0, start).map((text) => ({ type: 'same' as const, text })),
    ...lcsOps(a.slice(start, endA + 1), b.slice(start, endB + 1)),
    ...a.slice(endA + 1).map((text) => ({ type: 'same' as const, text })),
  ];

  let oldLine = 0;
  let newLine = 0;
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  const ops: DiffOp[] = [];
  for (const op of raw) {
    if (op.type === 'del') {
      oldLine++;
      removed++;
    } else if (op.type === 'add') {
      newLine++;
      added++;
    } else {
      oldLine++;
      newLine++;
      unchanged++;
    }
    ops.push({
      type: op.type,
      text: op.text,
      oldLine: op.type === 'add' ? null : oldLine,
      newLine: op.type === 'del' ? null : newLine,
    });
  }
  const truncated = ops.length > maxOps;
  return {
    ops: truncated ? ops.slice(0, Math.max(0, maxOps)) : ops,
    added,
    removed,
    unchanged,
    truncated,
  };
}
