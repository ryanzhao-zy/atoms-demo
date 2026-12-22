'use client';

import type { PerfSnapshot, VitalKey, VitalRating } from '@/lib/perf/types';
import {
  FRAME_BUDGET_60_MS,
  formatBytes,
  formatMs,
  formatNumber,
  formatTime,
  rateVitalOrNull,
} from '@/lib/perf/metrics';
import { cn } from '@/lib/client-utils';
import { BudgetRow, CopyButton, Empty, Fact, Section } from './shared';

const VITAL_LABELS: Record<VitalKey, string> = {
  lcp: 'LCP 最大内容绘制',
  cls: 'CLS 累计布局偏移',
  inp: 'INP ≈ 最大交互延迟',
  fcp: 'FCP 首次内容绘制',
  ttfb: 'TTFB 首字节',
};

const VITAL_HINTS: Record<VitalKey, string> = {
  lcp: '好 ≤2.5s · 差 >4s',
  cls: '好 ≤0.1 · 差 >0.25',
  inp: '好 ≤200ms · 差 >500ms',
  fcp: '好 ≤1.8s · 差 >3s',
  ttfb: '好 ≤800ms · 差 >1.8s',
};

const RATING_LABEL: Record<VitalRating, string> = {
  good: '良好',
  'needs-improvement': '需改进',
  poor: '差',
};

const RATING_TONE: Record<VitalRating, string> = {
  good: 'text-ok',
  'needs-improvement': 'text-warn',
  poor: 'text-err',
};

function vitalValue(key: VitalKey, value: number | null): string {
  if (value == null || !Number.isFinite(value)) return '—';
  if (key === 'cls') return value.toFixed(3);
  return formatMs(value);
}

function VitalRow({ k, value }: { k: VitalKey; value: number | null }) {
  const rating = rateVitalOrNull(k, value);
  return (
    <div className="flex items-center justify-between gap-2 border-b border-line/60 py-1 text-[11px] last:border-b-0">
      <div className="min-w-0">
        <span className="text-muted">{VITAL_LABELS[k]}</span>
        <span className="ml-2 text-[10px] text-dim">{VITAL_HINTS[k]}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2 font-mono">
        <span className="text-ink">{vitalValue(k, value)}</span>
        <span className={cn('w-10 text-right text-[10px]', rating ? RATING_TONE[rating] : 'text-dim')}>
          {rating ? RATING_LABEL[rating] : '—'}
        </span>
      </div>
    </div>
  );
}

/**
 * 「性能」Tab：浏览器可观测的前端性能。
 *
 * 与参考工程 PerformanceTab 同思路（实时帧率 → 预算条 → 原始采样），
 * 但从 3D 视口的 CPU/GPU 提交耗时换成了 Web 应用真正可观测的量：
 * rAF 帧间隔、主线程心跳延迟、长任务、Core Web Vitals、资源，以及预览 iframe 上报。
 */
export default function PerformanceTab({ snapshot }: { snapshot: PerfSnapshot }) {
  const { sample, vitals, longTasks, resources, preview } = snapshot;
  const topLongTasks = [...longTasks.recent].sort((a, b) => b.duration - a.duration).slice(0, 5);
  const slowest = resources.slowest;
  // 用快照自身的采样时间判断停滞（monitor 每 0.5s 发布一次新快照），避免渲染期调用 Date.now()
  const previewStale = preview ? (sample?.at ?? preview.receivedAt) - preview.receivedAt > 2500 : false;
  const previewBudgetPct = preview && preview.p95FrameMs > 0 ? (preview.p95FrameMs / FRAME_BUDGET_60_MS) * 100 : null;

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-line bg-panel-2/50 p-2.5 text-[10px] leading-4 text-dim">
        浏览器不暴露进程级 CPU / GPU 利用率。下面用 rAF 帧间隔、主线程心跳延迟、长任务与 60fps
        预算占用反映实时负载：60Hz 屏幕的 p95 帧间隔约 100% 即满帧，&gt;115% 有掉帧风险，&gt;150% 明显卡顿。FPS
        是浏览器合成帧率，不等同于业务实际渲染次数。
      </div>

      <Section title="实时帧率">
        {sample ? (
          <>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
              <Fact label="FPS" value={sample.visible ? String(sample.fps) : '暂停（标签页不可见）'} />
              <Fact label="采样窗口出帧" value={String(sample.frames)} />
              <Fact label="采样模式" value={sample.visible ? '连续 rAF' : '后台暂停'} />
              <Fact label="最近采样" value={formatTime(sample.at)} />
              <Fact
                label="JS heap"
                value={sample.heapUsedMiB != null ? `${sample.heapUsedMiB.toFixed(0)} MiB` : '不可用（仅 Chromium）'}
              />
              <Fact label="DOM 节点" value={formatNumber(sample.domNodes)} />
              <Fact label="DPR" value={sample.dpr.toFixed(2)} />
              <Fact label="视口" value={`${sample.viewportWidth}×${sample.viewportHeight}`} />
            </dl>
            {!sample.visible && (
              <p className="mt-2 text-[10px] leading-4 text-dim">
                标签页处于后台，rAF 已暂停；帧耗时统计为空窗口值，切回后自动恢复。
              </p>
            )}
          </>
        ) : (
          <Empty>等待采样…（页面开始出帧后每 0.5s 更新一次；标签页隐藏时暂停）</Empty>
        )}
      </Section>

      <Section title="帧耗时与预算">
        <div className="space-y-2.5">
          <BudgetRow
            label="帧间隔 p95"
            value={sample ? sample.p95FrameMs : null}
            budgetPct={sample ? sample.budgetPct : null}
          />
          <BudgetRow
            label="主线程心跳（250ms 定时器最大延迟）"
            value={sample ? sample.heartbeatMs : null}
            budgetPct={sample ? (sample.heartbeatMs / FRAME_BUDGET_60_MS) * 100 : null}
            budgetLabel="相对单帧预算"
          />
        </div>
        {sample && (
          <>
            <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
              <Fact label="平均帧间隔" value={formatMs(sample.avgFrameMs)} />
              <Fact label="最大帧间隔" value={formatMs(sample.maxFrameMs)} />
              <Fact label="掉帧（>25ms）" value={String(sample.droppedFrames)} />
              <Fact label="长帧（>50ms）" value={String(sample.jankFrames)} />
              <Fact label="心跳平均延迟" value={formatMs(sample.heartbeatAvgMs)} />
              <Fact label="预算口径" value="16.67ms（60fps）" />
            </dl>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-dim">
              <span>
                心跳/帧间隔{' '}
                {sample.visible && sample.fps > 0
                  ? `${Math.min(999, (sample.heartbeatMs / (1000 / sample.fps)) * 100).toFixed(0)}%`
                  : '—'}
              </span>
              <span>
                掉帧率{' '}
                {sample.frames > 1 ? `${((sample.droppedFrames / (sample.frames - 1)) * 100).toFixed(0)}%` : '0%'}
              </span>
            </div>
          </>
        )}
      </Section>

      <Section title="长任务（>50ms 主线程阻塞）">
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
          <Fact label="会话总数" value={String(longTasks.count)} />
          <Fact label="累计耗时" value={formatMs(longTasks.totalMs)} />
          <Fact label="最长" value={formatMs(longTasks.maxMs)} />
          <Fact label="阻塞时间（>50ms 部分）" value={formatMs(longTasks.blockingMs)} />
          <Fact label="本窗口次数" value={sample ? String(sample.longTaskCount) : '—'} />
          <Fact label="本窗口耗时" value={sample ? formatMs(sample.longTaskMs) : '—'} />
        </dl>
        {topLongTasks.length > 0 ? (
          <div className="mt-2 space-y-1">
            {topLongTasks.map((task, index) => (
              <div
                key={`${task.startTime}-${index}`}
                className="flex items-center justify-between gap-2 font-mono text-[10px]"
              >
                <span
                  className={cn(
                    'w-16 shrink-0',
                    task.duration > 200 ? 'text-err' : task.duration > 100 ? 'text-warn' : 'text-ink',
                  )}
                >
                  {formatMs(task.duration)}
                </span>
                <span className="min-w-0 flex-1 truncate text-dim">
                  页面加载后 {formatMs(task.startTime)}
                  {task.name ? ` · ${task.name}` : ''}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-2">
            <Empty>暂无长任务。Safari 等不支持 longtask 的浏览器会始终为空，可结合心跳延迟观察卡顿。</Empty>
          </div>
        )}
      </Section>

      <Section title="Core Web Vitals">
        <div>
          <VitalRow k="lcp" value={vitals.lcpMs} />
          <VitalRow k="cls" value={vitals.cls} />
          <VitalRow k="inp" value={vitals.inpMs} />
          <VitalRow k="fcp" value={vitals.fcpMs} />
          <VitalRow k="ttfb" value={vitals.ttfbMs} />
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-dim">
          <span>已捕获交互 {vitals.interactionCount} 次</span>
          {vitals.lcpElement && <span className="truncate">LCP 元素 {vitals.lcpElement}</span>}
        </div>
        <p className="mt-1.5 text-[10px] leading-4 text-dim">
          CLS / INP 为本次页面会话累计（INP 用 Event Timing 最大交互延迟近似）；FCP / LCP / TTFB 来自 Paint &amp;
          Navigation Timing。
        </p>
      </Section>

      <Section title="资源与加载">
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
          <Fact label="资源数" value={String(resources.count)} />
          <Fact label="传输大小" value={formatBytes(resources.transferBytes)} />
          <Fact label="解码大小" value={formatBytes(resources.decodedBytes)} />
          <Fact label="文档传输" value={formatBytes(vitals.transferBytes)} />
          <Fact label="DOMContentLoaded" value={formatMs(vitals.domContentLoadedMs)} />
          <Fact label="load" value={formatMs(vitals.loadMs)} />
        </dl>
        {resources.byType.length > 0 && (
          <div className="mt-2 truncate font-mono text-[10px] text-dim">
            {resources.byType
              .slice(0, 5)
              .map((t) => `${t.type} ×${t.count}`)
              .join(' · ')}
          </div>
        )}
        {slowest.length > 0 ? (
          <div className="mt-2 space-y-1">
            {slowest.map((r, index) => (
              <div key={`${r.startTime}-${r.name}-${index}`} className="flex items-center gap-2 font-mono text-[10px]">
                <span className="min-w-0 flex-1 truncate text-muted" title={r.name}>
                  {r.name}
                </span>
                <span className="w-14 shrink-0 truncate text-dim">{r.initiatorType}</span>
                <span className="w-16 shrink-0 text-right text-ink">{formatMs(r.durationMs)}</span>
                <span className="w-16 shrink-0 text-right text-dim">{formatBytes(r.transferBytes)}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-2">
            <Empty>暂无资源记录（Resource Timing）。</Empty>
          </div>
        )}
        <p className="mt-1.5 text-[10px] leading-4 text-dim">
          慢资源 Top 5；data: / 跨域资源可能没有 transferSize（显示 0 B）。fetch 流式接口的完整耗时见「事件」Tab 的
          stream 频道。
        </p>
      </Section>

      <Section
        title="预览 iframe（生成的应用本身）"
        right={preview ? <CopyButton text={preview.text} label="复制预览采样" /> : undefined}
      >
        {preview ? (
          <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-dim">
              <span className="truncate text-muted" title={preview.path}>
                {preview.path}
              </span>
              <span>· 上报于 {formatTime(preview.receivedAt)}</span>
              {previewStale && <span className="text-warn">· 采样停滞</span>}
              {preview.title && <span className="truncate">· {preview.title}</span>}
            </div>
            <div className="mt-2">
              <BudgetRow label="预览帧间隔 p95" value={preview.p95FrameMs} budgetPct={previewBudgetPct} />
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
              <Fact label="预览 FPS" value={preview.visibility === 'hidden' ? '暂停' : String(preview.fps)} />
              <Fact label="采样窗口出帧" value={String(preview.frames)} />
              <Fact label="长任务" value={`${preview.longTaskCount} 次 · 最长 ${formatMs(preview.longTaskMaxMs)}`} />
              <Fact label="长任务耗时" value={formatMs(preview.longTaskMs)} />
              <Fact
                label="运行错误"
                value={String(preview.errors)}
                tone={preview.errors > 0 ? 'text-err' : undefined}
              />
              <Fact label="主线程心跳" value={formatMs(preview.heartbeatMs)} />
              <Fact label="DOM 节点" value={formatNumber(preview.domNodes)} />
              <Fact
                label="JS heap"
                value={preview.heapUsedMiB != null ? `${preview.heapUsedMiB.toFixed(0)} MiB` : '—'}
              />
              <Fact label="load" value={formatMs(preview.loadMs)} />
              <Fact label="TTFB" value={formatMs(preview.ttfbMs)} />
              <Fact label="FCP" value={formatMs(preview.fcpMs)} />
              <Fact label="LCP" value={formatMs(preview.lcpMs)} />
              <Fact label="CLS" value={preview.cls != null ? preview.cls.toFixed(3) : '—'} />
              <Fact label="平均帧间隔" value={formatMs(preview.avgFrameMs)} />
              <Fact label="长帧（>50ms）" value={String(preview.jankFrames)} />
              <Fact label="资源" value={`${preview.resourceCount} 个 · ${formatBytes(preview.transferBytes)}`} />
              <Fact
                label="视口"
                value={`${preview.viewportWidth}×${preview.viewportHeight} @${preview.dpr.toFixed(2)}`}
              />
              <Fact label="可见性" value={preview.visibility} />
            </dl>
            <p className="mt-2 text-[10px] leading-4 text-dim">
              预览 iframe 与宿主跨 origin，宿主读不到其 Performance API；数据由注入到预览文档内的性能探针通过
              postMessage 每 0.5s 上报。
            </p>
          </>
        ) : (
          <Empty>
            尚未收到预览 iframe 上报。工作台 / 发布页的可见预览会注入性能探针并自动采样；当前页面没有预览时本区为空。
          </Empty>
        )}
      </Section>

      <Section title="原始采样" right={sample ? <CopyButton text={sample.text} label="复制采样" /> : undefined}>
        {sample ? (
          <p className="break-all font-mono text-[10px] leading-4 text-muted">{sample.text}</p>
        ) : (
          <Empty>等待首个采样窗口…</Empty>
        )}
      </Section>
    </div>
  );
}
