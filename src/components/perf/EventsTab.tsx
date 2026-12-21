'use client';

import { useMemo, useRef, useState } from 'react';
import type { PerfEvent, PerfSnapshot } from '@/lib/perf/types';
import {
  clearPerfEvents,
  currentPerfRunId,
  exportPerfJson,
  importPerfJson,
  startPerfRun,
} from '@/lib/perf/bus';
import { buildPerfIncidentBundle } from '@/lib/perf/report';
import { CopyButton, Empty, EventRow, Fact, Section } from './shared';

const BTN_CLASS =
  'rounded-md border border-line-2 px-2 py-0.5 text-[11px] text-muted transition hover:bg-panel-3 hover:text-ink';

export default function EventsTab({
  events,
  snapshot,
  runLabel,
  onRefresh,
}: {
  events: readonly PerfEvent[];
  snapshot: PerfSnapshot;
  runLabel: string;
  onRefresh: () => void;
}) {
  const [hideFrames, setHideFrames] = useState(true);
  const [importError, setImportError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const visibleEvents = useMemo(() => {
    const recent = [...events].reverse().slice(0, 150);
    return hideFrames ? recent.filter((event) => !(event.channel === 'perf' && event.name === 'frame')) : recent;
  }, [events, hideFrames]);

  const context = useMemo<Record<string, unknown>>(
    () => ({
      title: typeof document !== 'undefined' ? document.title : '',
      route: typeof window !== 'undefined' ? window.location.pathname : '',
      previewPath: snapshot.preview?.path ?? null,
    }),
    [snapshot.preview?.path],
  );

  const bundle = useMemo(
    () =>
      buildPerfIncidentBundle({
        events,
        runId: currentPerfRunId(),
        snapshot,
        context,
      }),
    [events, snapshot, context],
  );
  const incidentJson = useMemo(() => JSON.stringify(bundle, null, 2), [bundle]);
  const rawJson = useMemo(() => exportPerfJson(), [events]);

  const downloadIncident = () => {
    const blob = new Blob([incidentJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `nucleus-perf-${bundle.runId}-${new Date(bundle.exportedAt)
      .toISOString()
      .replace(/[:.]/g, '-')}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const importJson = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    try {
      importPerfJson(await file.text());
      onRefresh();
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    }
  };

  const clear = () => {
    clearPerfEvents();
    startPerfRun(runLabel);
    onRefresh();
  };

  const env = snapshot.environment;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={clear} className={BTN_CLASS}>
          清空
        </button>
        <CopyButton
          text={incidentJson}
          label="事故包"
          copiedLabel="已复制事故包"
          className={BTN_CLASS}
        />
        <CopyButton text={bundle.summary} label="摘要" className={BTN_CLASS} />
        <CopyButton text={rawJson} label="原始 JSON" className={BTN_CLASS} />
        <button type="button" onClick={downloadIncident} className={BTN_CLASS}>
          下载
        </button>
        <button type="button" onClick={() => fileRef.current?.click()} className={BTN_CLASS}>
          导入
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            void importJson(file);
          }}
        />
        <label className="ml-auto flex shrink-0 items-center gap-1.5 text-[11px] text-muted">
          <input
            type="checkbox"
            checked={hideFrames}
            onChange={(event) => setHideFrames(event.target.checked)}
            className="accent-[#8b6cff]"
          />
          隐藏 frame
        </label>
      </div>

      {importError && (
        <div className="rounded-md border border-err/30 bg-err/10 px-2 py-1 text-[11px] text-err">
          {importError}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-dim">
        <span>{events.length} 条事件</span>
        <span>· 显示最近 {visibleEvents.length} 条</span>
        {bundle.eventStats.framesOmitted > 0 && <span>· 事故包剔除 frame {bundle.eventStats.framesOmitted} 条</span>}
        {snapshot.activeStreams > 0 && (
          <span className="text-accent-2">· {snapshot.activeStreams} 个 SSE 流进行中</span>
        )}
      </div>

      <div className="rounded-lg border border-line bg-bg/40 p-1">
        {visibleEvents.length > 0 ? (
          visibleEvents.map((event, index) => <EventRow key={`${event.id}-${index}`} event={event} />)
        ) : (
          <div className="p-2">
            <Empty>暂无事件。操作页面（生成 / 切换版本 / 刷新预览）后再回来看。</Empty>
          </div>
        )}
      </div>

      <Section title="现场环境">
        {env ? (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
            <div className="col-span-2">
              <Fact label="URL" value={env.url} />
            </div>
            <Fact
              label="视口 / DPR"
              value={`${env.viewport.width}×${env.viewport.height} @${env.viewport.dpr.toFixed(2)}`}
            />
            <Fact
              label="可见性 / 焦点"
              value={`${env.visibility} / ${env.focused ? 'focused' : 'blurred'}`}
            />
            <Fact
              label="CPU 核心"
              value={env.hardwareConcurrency != null ? `${env.hardwareConcurrency} 核` : '—'}
            />
            <Fact
              label="设备内存"
              value={env.deviceMemoryGiB != null ? `${env.deviceMemoryGiB} GiB` : '—'}
            />
            <Fact label="语言" value={env.language} />
            <Fact
              label="本页捕获错误"
              value={String(snapshot.errorCount)}
              tone={snapshot.errorCount > 0 ? 'text-err' : undefined}
            />
            <div className="col-span-2">
              <Fact label="User-Agent" value={env.userAgent} />
            </div>
          </dl>
        ) : (
          <Empty>环境信息加载中…</Empty>
        )}
      </Section>

      <p className="text-[10px] leading-4 text-dim">
        事故包 = 摘要 + 环境 + 性能快照 + 过滤后的事件（默认剔除 frame 采样，最多 400 条），可直接粘到工单/群里；「导入」可回放别人导出的事故包。
      </p>
    </div>
  );
}
