/**
 * View Transitions API 渐进增强（P1）：
 * - 支持 `document.startViewTransition` 且未开启 reduced-motion 时，用交叉淡入过渡包裹路由跳转；
 * - 不支持 / 降级时静默回退到普通 `router.push`（页面自身仍有 CSS 入场动画）。
 */
type TransitionDocument = Document & {
  startViewTransition?: (callback: () => void | Promise<void>) => { finished?: Promise<void> } | undefined;
};

export function navigateWithTransition(router: { push: (href: string) => void }, href: string): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    router.push(href);
    return;
  }
  const doc = document as TransitionDocument;
  const reduced =
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof doc.startViewTransition !== 'function' || reduced) {
    router.push(href);
    return;
  }
  try {
    const transition = doc.startViewTransition(() => {
      router.push(href);
      // 给 Next / React 一帧提交新页面树，让新快照尽量捕获目标页；超时也不阻塞跳转
      return new Promise<void>((resolve) => window.setTimeout(resolve, 70));
    });
    void transition?.finished?.catch(() => {});
  } catch {
    router.push(href);
  }
}
