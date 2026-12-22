import type { VersionMetaDTO } from '../types.ts';

export interface ComparePair {
  from: VersionMetaDTO;
  to: VersionMetaDTO;
}

/** 为某个预览版本解析「对比基线」：优先 parentId，其次版本号前一个；无前序返回 null */
export function resolveComparePair(
  versions: readonly VersionMetaDTO[],
  previewVersionId: string | null,
): ComparePair | null {
  if (!previewVersionId) return null;
  const to = versions.find((version) => version.id === previewVersionId);
  if (!to) return null;
  let from = to.parentId ? versions.find((version) => version.id === to.parentId) : undefined;
  if (!from) {
    const sorted = [...versions].sort((a, b) => a.number - b.number);
    const index = sorted.findIndex((version) => version.id === to.id);
    from = index > 0 ? sorted[index - 1] : undefined;
  }
  if (!from || from.id === to.id) return null;
  return { from, to };
}
