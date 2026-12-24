'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Code2, Copy, Download, FileCode2, FolderTree, Package, X } from 'lucide-react';
import type { VersionMetaDTO } from '@/lib/types';
import { copyToClipboard } from '@/lib/client-utils';
import { buildProjectPackage, projectZipName } from '@/lib/project-package';
import { createZipBlob } from '@/lib/zip';

/** 源码弹窗：多文件工程展示文件树，单文件 HTML 展示整篇；均支持复制 / 下载（工程可导出 zip 工程包） */
export function CodeModal({
  version,
  title,
  onClose,
}: {
  version: VersionMetaDTO;
  title?: string;
  onClose: () => void;
}) {
  const [files, setFiles] = useState<Record<string, string> | null | undefined>(undefined);
  const [raw, setRaw] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      fetch(`/api/versions/${version.id}/files`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error('加载失败'))))
        .then((d: { files: Record<string, string> | null }) => d.files),
      fetch(`/api/versions/${version.id}/raw?bridge=0`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error('加载失败'))))
        .catch(() => '// 源码加载失败，请关闭后重试'),
    ])
      .then(([projFiles, htmlText]) => {
        if (!alive) return;
        const hasFiles = projFiles && Object.keys(projFiles).length > 0;
        setFiles(hasFiles ? projFiles : null);
        setRaw(htmlText);
        if (hasFiles) setActive(Object.keys(projFiles)[0] ?? null);
      })
      .catch(() => {
        if (alive) {
          setFiles(null);
          setRaw('// 源码加载失败，请关闭后重试');
        }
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

  const isProject = Boolean(files && Object.keys(files).length > 0);
  const tree = useMemo(() => (files ? Object.keys(files) : []), [files]);
  const activeContent = useMemo(() => (active && files ? (files[active] ?? null) : null), [active, files]);
  const shown = isProject ? activeContent : raw;
  const lines = shown ? shown.split('\n').length : 0;
  const bytes = shown ? new Blob([shown]).size : 0;

  async function copy() {
    if (!shown) return;
    const target = shown;
    const ok = await copyToClipboard(target);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  }

  function download() {
    if (!shown) return;
    const name =
      isProject && active ? active.split('/').pop()! : `nucleus-v${version.number}${isProject ? '.txt' : '.html'}`;
    saveBlob(new Blob([shown], { type: 'text/plain;charset=utf-8' }), name);
  }

  /** 导出工程包：源码 + package.json / vite 配置 / README / preview.html，解压即可 npm install && npm run dev */
  function downloadPackage() {
    if (!files) return;
    const entries = buildProjectPackage({
      files,
      html: raw,
      title: title || `nucleus-v${version.number}`,
      version: version.number,
    });
    saveBlob(createZipBlob(entries, new Date()), projectZipName(title || 'nucleus-app', version.number));
  }

  function saveBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex h-[82vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-line-2 bg-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex h-12 flex-none items-center gap-2.5 border-b border-line px-4">
          <Code2 className="size-4 text-accent" />
          <span className="text-sm font-semibold">v{version.number} 源码</span>
          <span className="text-[11px] text-dim">
            {isProject
              ? `${tree.length} 个文件 · 工程源码`
              : lines > 0
                ? `${lines} 行 · ${(bytes / 1024).toFixed(1)} KB · 单文件 HTML`
                : '加载中…'}
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              disabled={!shown}
              onClick={() => void copy()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line-2 bg-panel-2 px-2.5 py-1.5 text-xs text-muted transition hover:text-ink disabled:opacity-40"
            >
              {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
              {copied ? '已复制' : '复制'}
            </button>
            {isProject && (
              <button
                type="button"
                onClick={downloadPackage}
                title="含 package.json / vite 配置 / README / preview.html，解压后 npm install && npm run dev"
                className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-xs text-accent-2 transition hover:bg-accent/20"
              >
                <Package className="size-3.5" />
                下载工程包
              </button>
            )}
            <button
              type="button"
              disabled={!shown}
              onClick={download}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line-2 bg-panel-2 px-2.5 py-1.5 text-xs text-muted transition hover:text-ink disabled:opacity-40"
            >
              <Download className="size-3.5" />
              {isProject ? '下载当前文件' : '下载 HTML'}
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
        <div className="flex min-h-0 flex-1">
          {isProject && (
            <aside className="scroll-thin w-56 flex-none overflow-auto border-r border-line bg-panel-2/50 p-2">
              <div className="flex items-center gap-1.5 px-1.5 pb-2 text-[11px] font-medium text-dim">
                <FolderTree className="size-3.5" />
                文件
              </div>
              <p className="px-1.5 pb-2 text-[10.5px] leading-relaxed text-dim">
                导出工程包会另附 package.json / vite 配置 / README / preview.html
              </p>
              {tree.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setActive(name)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-mono text-[11px] transition ${
                    active === name ? 'bg-accent/10 text-accent-2' : 'text-muted hover:bg-panel-2 hover:text-ink'
                  }`}
                >
                  <FileCode2 className="size-3.5 shrink-0 text-dim" />
                  <span className="truncate">{name}</span>
                </button>
              ))}
            </aside>
          )}
          <pre className="scroll-thin min-h-0 flex-1 overflow-auto whitespace-pre p-4 font-mono text-[12px] leading-relaxed text-muted">
            {shown ?? '加载中…'}
          </pre>
        </div>
      </div>
    </div>
  );
}
