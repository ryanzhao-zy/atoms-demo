/**
 * BuildSketch：把流式 HTML 原文变换成「施工素描」视图模型。
 *
 * 原则：只反映「已经出现的事实」（里程碑只增不减、遥测用真实计数），
 * 不预测未发生的部分、不显示假百分比。纯函数，Node 可测。
 */

export type SketchMilestoneId = 'doc' | 'style' | 'structure' | 'controls' | 'logic' | 'storage' | 'finish';

export interface SketchMilestone {
  id: SketchMilestoneId;
  label: string;
}

export const SKETCH_MILESTONES: readonly SketchMilestone[] = [
  { id: 'doc', label: '文档骨架' },
  { id: 'style', label: '样式' },
  { id: 'structure', label: '页面结构' },
  { id: 'controls', label: '交互控件' },
  { id: 'logic', label: '交互逻辑' },
  { id: 'storage', label: '本地持久化' },
  { id: 'finish', label: '收尾' },
];

export interface BuildSketchView {
  chars: number;
  bytes: number;
  lines: number;
  controls: number;
  /** 已出现的里程碑（按固定顺序） */
  milestones: SketchMilestone[];
  /** 下一个尚未出现的里程碑（null = 全部达成） */
  nextMilestone: SketchMilestone | null;
  /** 当前施工状态文案（基于最后一个已达成的里程碑） */
  phaseLabel: string;
}

const CONTROL_RE = /<(button|input|select|textarea)\b/gi;

function utf8Bytes(text: string): number {
  if (!text) return 0;
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  // 极端环境兜底：估算 UTF-8 长度
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
  }
  return bytes;
}

function milestoneHits(text: string, controls: number): Record<SketchMilestoneId, boolean> {
  return {
    doc: /<!doctype\b|<html[\s>]/i.test(text),
    style: /<style[\s>]/i.test(text),
    structure: /<body[\s>]|<main[\s>]|<header[\s>]|<section[\s>]/i.test(text),
    controls: controls > 0,
    logic: /<script[\s>]/i.test(text),
    storage: /localStorage|sessionStorage/i.test(text),
    finish: /<\/html>/i.test(text),
  };
}

function phaseLabelFor(milestones: readonly SketchMilestone[], text: string): string {
  if (!text.trim()) return '正在响应…';
  const last = milestones.length > 0 ? milestones[milestones.length - 1] : null;
  if (!last) return '正在落笔…';
  switch (last.id) {
    case 'doc':
      return '正在写文档骨架…';
    case 'style':
      return '正在补样式细节…';
    case 'structure':
      return '正在搭页面结构…';
    case 'controls':
      return '正在摆交互控件…';
    case 'logic':
      return '正在写交互逻辑…';
    case 'storage':
      return '正在接入本地持久化…';
    case 'finish':
      return '正在收尾…';
    default:
      return '正在搭建…';
  }
}

export function extractSketch(partialHtml: string): BuildSketchView {
  const text = typeof partialHtml === 'string' ? partialHtml : '';
  const chars = text.length;
  const bytes = utf8Bytes(text);
  const lines = text ? text.split('\n').length : 0;
  const controls = (text.match(CONTROL_RE) ?? []).length;
  const hits = milestoneHits(text, controls);
  const milestones = SKETCH_MILESTONES.filter((m) => hits[m.id]);
  const nextMilestone = SKETCH_MILESTONES.find((m) => !hits[m.id]) ?? null;
  return {
    chars,
    bytes,
    lines,
    controls,
    milestones,
    nextMilestone,
    phaseLabel: phaseLabelFor(milestones, text),
  };
}
