'use client';

import { useCallback, useRef, type Dispatch, type RefObject } from 'react';
import type { AgentId, SSEEvent, VerifyIssue } from '@/lib/types';
import { streamPost } from '@/lib/client/sse';
import { getPreviewOrigin } from '@/lib/client/preview';
import type { FlowKind, RunKindUi, WorkspaceAction } from '@/lib/view/workspace';
import { toast } from '../toast';
import { analyzeLayout, type LayoutGeometry } from '@/lib/layout-check';

export const PROBE_WINDOW_MS = 2500;
/** 桌面视口补采窗口：布局稳定即可,runtime-error 在加载期就会抛,比手机视口短 */
const PROBE_DESKTOP_WINDOW_MS = 1200;
const PROBE_VIEWPORTS = [
  { name: '390px', w: 390, h: 844, windowMs: PROBE_WINDOW_MS },
  { name: '1280px', w: 1280, h: 800, windowMs: PROBE_DESKTOP_WINDOW_MS },
] as const;
const DELTA_FLUSH_MS = 60;
const CANCELLED_TOAST = '已取消本次生成 · 若占用每日额度将自动返还';

function abortError(): Error {
  return typeof DOMException !== 'undefined'
    ? new DOMException('Aborted', 'AbortError')
    : Object.assign(new Error('Aborted'), { name: 'AbortError' });
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

/** 单视口探测:隐藏 iframe(第二 origin + bridge)收集 runtime-error 与布局几何;支持 AbortSignal 提前结束 */
function runViewportProbe(
  versionId: string,
  viewport: { name: string; w: number; h: number },
  windowMs: number,
  signal?: AbortSignal,
): Promise<VerifyIssue[]> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const src = `${getPreviewOrigin()}/api/versions/${versionId}/raw?bridge=1&probe=${Date.now()}`;
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    iframe.style.cssText = `position:fixed;width:${viewport.w}px;height:${viewport.h}px;left:-10000px;top:0;border:0;opacity:0;pointer-events:none;`;
    iframe.src = src;
    const issues: VerifyIssue[] = [];
    const seen = new Set<string>();
    let layoutGeometry: LayoutGeometry | null = null;
    let done = false;
    let timer = 0;
    const cleanup = () => {
      window.removeEventListener('message', onMsg);
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      try {
        iframe.remove();
      } catch {
        /* ignore */
      }
    };
    const finish = () => {
      if (done) return;
      done = true;
      cleanup();
      // 布局几何判定（溢出 / 网格错位 / 控件不可达）与运行时错误同批上报，blocker 会进自愈
      if (layoutGeometry) issues.push(...analyzeLayout(layoutGeometry));
      // 标注视口来源,便于修复时区分「仅窄屏 / 仅桌面」的几何问题(如 100vw 含滚动条错位只在桌面现形)
      for (const issue of issues) issue.message = `[${viewport.name}] ${issue.message}`;
      resolve(issues);
    };
    const onAbort = () => {
      if (done) return;
      done = true;
      cleanup();
      reject(abortError());
    };
    const onMsg = (e: MessageEvent) => {
      if (e.source !== iframe.contentWindow) return;
      const data = e.data as {
        __atoms?: number;
        type?: string;
        payload?: { message?: string; stack?: string } | LayoutGeometry;
      } | null;
      if (!data || data.__atoms !== 1) return;
      if (data.type === 'layout-geometry') {
        // 只取最后一次采样（入场动画结束后），布局判定全在 analyzeLayout 纯函数里
        layoutGeometry = data.payload as LayoutGeometry;
        return;
      }
      if (data.type !== 'runtime-error') return;
      const message = String((data.payload as { message?: string })?.message ?? '未知运行时错误');
      if (/ResizeObserver loop/i.test(message)) return;
      if (seen.has(message)) return;
      seen.add(message);
      issues.push({
        code: 'RUNTIME_ERROR',
        severity: 'blocker',
        message: message.slice(0, 500),
        detail: (data.payload as { stack?: string })?.stack?.slice(0, 1000),
      });
    };
    window.addEventListener('message', onMsg);
    signal?.addEventListener('abort', onAbort, { once: true });
    iframe.addEventListener(
      'load',
      () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(finish, windowMs);
      },
      { once: true },
    );
    document.body.appendChild(iframe);
    timer = window.setTimeout(finish, windowMs + 2500);
  });
}

/**
 * 双视口客户端探测:390×844 手机(主窗口,承接 ProbeHud 倒计时)→ 1280×800 桌面补采,
 * 治「100vw 含滚动条 / 居中列错位」这类只在宽视口现形的几何问题;合并去重后一次性 POST /probe。
 * 任一视口阶段被取消即整体 AbortError(取消链路与单视口时代一致)。
 */
async function runClientProbe(versionId: string, windowMs: number, signal?: AbortSignal): Promise<VerifyIssue[]> {
  const merged: VerifyIssue[] = [];
  const seen = new Set<string>();
  for (const vp of PROBE_VIEWPORTS) {
    if (signal?.aborted) throw abortError();
    const issues = await runViewportProbe(versionId, vp, vp.windowMs ?? windowMs, signal);
    for (const issue of issues) {
      const key = `${issue.code}|${issue.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(issue);
    }
  }
  return merged;
}

/** delta 合批：60ms 内累积多个 token 增量后一次性进入 reducer，避免每 token 重渲染 */
function makeDeltaBatcher(dispatch: Dispatch<WorkspaceAction>) {
  let buf = '';
  let timer: number | null = null;
  const flush = () => {
    if (timer != null) {
      window.clearTimeout(timer);
      timer = null;
    }
    if (!buf) return;
    const text = buf;
    buf = '';
    dispatch({ type: 'run/delta', text });
  };
  return {
    push(text: string) {
      buf += text;
      if (timer != null) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (!buf) return;
        const next = buf;
        buf = '';
        dispatch({ type: 'run/delta', text: next });
      }, DELTA_FLUSH_MS);
    },
    flush,
  };
}

export interface StartRunOptions {
  url: string;
  body: unknown;
  kind: RunKindUi;
  agent: AgentId | null;
  label: string;
  flow: FlowKind;
  headers?: Record<string, string>;
}

export interface WorkspaceRunsApi {
  startRun: (opts: StartRunOptions) => Promise<string | null>;
  triggerProbe: (startVersionId: string) => Promise<void>;
  stop: () => void;
  probingRef: RefObject<string | null>;
  busyRef: RefObject<boolean>;
}

/**
 * 工作台流式运行引擎：
 * - startRun：SSE 消费 / delta 合批 / AbortController / probe_request 转交探测循环；
 * - triggerProbe：runClientProbe（390×844 主窗口 + 1280×800 桌面补采）→ POST /probe →（必要时自愈）→ 再探测 循环；
 * - stop：AbortSignal 全链路取消（含等待中的客户端探测）；取消后 dispatch run/cancelled + 配额返还提示 toast。
 *   注意：stop() 会先等 /cancel 服务端收口再 abort 本地流，快环境下 SSE 可能已随 error(CANCELLED)+done 干净关闭
 *   （不抛 AbortError）——因此服务端下发 error code=CANCELLED 时同样按取消收口（toast + run/cancelled）。
 */
export function useWorkspaceRuns({
  projectId,
  dispatch,
  refreshDetail,
}: {
  projectId: string;
  dispatch: Dispatch<WorkspaceAction>;
  refreshDetail: () => Promise<void>;
}): WorkspaceRunsApi {
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const probingRef = useRef<string | null>(null);

  const triggerProbe = useCallback(
    async (startVersionId: string): Promise<void> => {
      busyRef.current = true;
      let versionId: string | null = startVersionId;
      while (versionId) {
        probingRef.current = versionId;
        dispatch({ type: 'run/probe-start', versionId });
        const ctrl = new AbortController();
        abortRef.current = ctrl;

        let issues: VerifyIssue[] = [];
        let abortedEarly = false;
        try {
          issues = await runClientProbe(versionId, PROBE_WINDOW_MS, ctrl.signal);
        } catch (err) {
          if (isAbortError(err) || ctrl.signal.aborted) abortedEarly = true;
          else issues = [];
        }
        if (abortedEarly) {
          dispatch({ type: 'run/end' });
          busyRef.current = false;
          abortRef.current = null;
          dispatch({ type: 'run/cancelled' });
          toast.info(CANCELLED_TOAST);
          return;
        }
        // warning（如间距不完全一致）只提示不拦截；blocker（运行时错误 / 布局错位 / 溢出 / 控件不可达）才触发自愈
        const ok = !issues.some((i) => i.severity !== 'warning');
        dispatch({ type: 'probe/checked', ok, issues });

        let nextProbe: string | null = null;
        let failed: { code?: string; message: string } | null = null;
        let errorSeen = false;
        let doneVersion: string | null = null;
        let aborted = false;
        let serverCancelled = false;
        const deltas = makeDeltaBatcher(dispatch);
        try {
          await streamPost(
            `/api/projects/${projectId}/probe`,
            { versionId, ok, issues },
            {
              signal: ctrl.signal,
              onEvent: (ev: SSEEvent) => {
                if (ev.type === 'delta') {
                  deltas.push(ev.text);
                  return;
                }
                deltas.flush();
                dispatch({ type: 'sse', event: ev });
                if (ev.type === 'probe_request') nextProbe = ev.versionId;
                else if (ev.type === 'version') doneVersion = ev.version.id;
                else if (ev.type === 'error') {
                  failed = { code: ev.code, message: ev.message };
                  errorSeen = true;
                  if (ev.code === 'CANCELLED') serverCancelled = true;
                } else if (ev.type === 'done') {
                  if (ev.status === 'verifying' && ev.versionId) nextProbe = nextProbe ?? ev.versionId;
                }
              },
            },
          );
          deltas.flush();
        } catch (err) {
          deltas.flush();
          aborted = isAbortError(err) || ctrl.signal.aborted;
          failed = {
            message: aborted ? '已取消本次生成' : err instanceof Error ? err.message : '探测回报失败',
          };
        }
        await refreshDetail().catch(() => {});
        if (nextProbe && !aborted && !serverCancelled) {
          versionId = nextProbe;
          continue;
        }
        dispatch({ type: 'run/end' });
        busyRef.current = false;
        abortRef.current = null;
        if (aborted || serverCancelled) {
          dispatch({ type: 'run/cancelled' });
          toast.info(CANCELLED_TOAST);
        } else if (failed && !errorSeen) {
          dispatch({ type: 'run/error', message: failed.message, code: failed.code });
        }
        if (doneVersion) dispatch({ type: 'preview/select', versionId: doneVersion });
        versionId = null;
      }
    },
    [dispatch, projectId, refreshDetail],
  );

  const startRun = useCallback(
    async (opts: StartRunOptions): Promise<string | null> => {
      if (busyRef.current) return '正在处理中，请稍候';
      busyRef.current = true;
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      dispatch({ type: 'run/start', kind: opts.kind, agent: opts.agent, label: opts.label, flow: opts.flow });

      const deltas = makeDeltaBatcher(dispatch);
      let pendingProbe: string | null = null;
      let failed: { code?: string; message: string } | null = null;
      let errorSeen = false;
      let doneVersion: string | null = null;
      let aborted = false;
      let serverCancelled = false;
      try {
        const res = await streamPost(opts.url, opts.body, {
          headers: opts.headers,
          signal: ctrl.signal,
          onEvent: (ev: SSEEvent) => {
            if (ev.type === 'delta') {
              deltas.push(ev.text);
              return;
            }
            deltas.flush();
            dispatch({ type: 'sse', event: ev });
            if (ev.type === 'probe_request') pendingProbe = ev.versionId;
            else if (ev.type === 'version') doneVersion = ev.version.id;
            else if (ev.type === 'error') {
              failed = { code: ev.code, message: ev.message };
              errorSeen = true;
              if (ev.code === 'CANCELLED') serverCancelled = true;
            } else if (ev.type === 'done') {
              if (ev.status === 'verifying' && ev.versionId) pendingProbe = pendingProbe ?? ev.versionId;
            }
          },
        });
        deltas.flush();
        if (res.json) {
          await refreshDetail().catch(() => {});
          dispatch({ type: 'run/end' });
          busyRef.current = false;
          abortRef.current = null;
          return null;
        }
      } catch (err) {
        deltas.flush();
        aborted = isAbortError(err) || ctrl.signal.aborted;
        failed = { message: aborted ? '已取消本次生成' : err instanceof Error ? err.message : '请求失败' };
      }
      await refreshDetail().catch(() => {});
      if (pendingProbe && !aborted && !serverCancelled) {
        // 探测循环接管（run 由 probe-start 替换，busyRef 保持 true）
        void triggerProbe(pendingProbe);
        return null;
      }
      dispatch({ type: 'run/end' });
      busyRef.current = false;
      abortRef.current = null;
      if (aborted || serverCancelled) {
        dispatch({ type: 'run/cancelled' });
        toast.info(CANCELLED_TOAST);
        return '已取消本次生成';
      }
      if (failed && !errorSeen) dispatch({ type: 'run/error', message: failed.message, code: failed.code });
      if (doneVersion) dispatch({ type: 'preview/select', versionId: doneVersion });
      return failed?.message ?? null;
    },
    [dispatch, refreshDetail, triggerProbe],
  );

  const stop = useCallback(() => {
    // 服务端任务与 SSE 订阅已解耦：先显式请求取消（服务端等待收口返回后再中止本地流，避免界面先提示已取消、后台仍处于 building）
    const ctrl = abortRef.current;
    let aborted = false;
    const abortLocal = () => {
      if (aborted) return;
      aborted = true;
      ctrl?.abort();
    };
    const timer = window.setTimeout(abortLocal, 1500);
    void fetch(`/api/projects/${projectId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
      .catch(() => {})
      .finally(() => {
        window.clearTimeout(timer);
        abortLocal();
      });
  }, [projectId]);

  return { startRun, triggerProbe, stop, probingRef, busyRef };
}
