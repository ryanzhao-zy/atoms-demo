/** 工作台建议条（上下文下一步）：纯函数生成，组件只负责渲染与派发 */

export type SuggestionKind = 'fill' | 'publish' | 'compare';

export interface Suggestion {
  id: string;
  kind: SuggestionKind;
  label: string;
}

export const QUICK_EDIT_SUGGESTIONS = ['换成暗色主题', '优化视觉与动效细节', '加一个搜索框'];

export function deriveSuggestions(opts: { ready: boolean; canCompare: boolean; dismissed?: boolean }): Suggestion[] {
  if (!opts.ready || opts.dismissed) return [];
  const list: Suggestion[] = QUICK_EDIT_SUGGESTIONS.map((label, index) => ({
    id: `fill-${index}`,
    kind: 'fill',
    label,
  }));
  if (opts.canCompare) list.push({ id: 'compare', kind: 'compare', label: '对比上一版本' });
  list.push({ id: 'publish', kind: 'publish', label: '发布应用' });
  return list;
}
