'use client';

import { useEffect, useState } from 'react';
import { Check, Code2, Copy, Download, X } from 'lucide-react';
import type { VersionMetaDTO } from '@/lib/types';
import { copyToClipboard } from '@/lib/client-utils';

/** 源码弹窗：展示完整单文件 HTML，支持复制 / 下载 */
export function CodeModal({ version, onClose }: { version: VersionMetaDTO; onClose: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`/api/versions/${version.id}/raw?bridge=0`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error('加载失败'))))
      .then((text) => {
        if (alive) setCode(text);
      })
      .catch(() => {
        if (alive) setCode('// 源码加载失败，请关闭后重试');
      });
    return () => {
      alive = false;
    };
  }, [version.id]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function download() {
    if (!code) return;
    const blob = new Blob([code], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nucleus-v${version.number}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const lines = code ? code.split('\n').length : 0;
  const bytes = code ? new Blob([code]).size : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line-2 bg-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex h-12 flex-none items-center gap-2.5 border-b border-line px-4">
          <Code2 className="size-4 text-accent" />
          <span className="text-sm font-semibold">v{version.number} 源码</span>
          <span className="text-[11px] text-dim">
            {lines > 0 ? `${lines} 行 · ${(bytes / 1024).toFixed(1)} KB · 单文件 HTML` : '加载中…'}
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              disabled={!code}
              onClick={async () => {
                if (!code) return;
                const ok = await copyToClipboard(code);
                if (ok) {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line-2 bg-panel-2 px-2.5 py-1.5 text-xs text-muted transition hover:text-ink disabled:opacity-40"
            >
              {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
              {copied ? '已复制' : '复制'}
            </button>
            <button
              type="button"
              disabled={!code}
              onClick={download}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line-2 bg-panel-2 px-2.5 py-1.5 text-xs text-muted transition hover:text-ink disabled:opacity-40"
            >
              <Download className="size-3.5" />
              下载 HTML
            </button>
            <button
              type="button"
              aria-label="关闭"
              onClick={onClose}
              className="ml-1 grid size-8 place-items-center rounded-lg text-dim transition hover:bg-panel-2 hover:text-ink"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
        <pre className="scroll-thin min-h-0 flex-1 overflow-auto whitespace-pre p-4 font-mono text-[12px] leading-relaxed text-muted">
          {code ?? '加载中…'}
        </pre>
      </div>
    </div>
  );
}
