import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FRAME_BUDGET_60_MS,
  buildPreviewReport,
  createInitialVitals,
  formatBytes,
  formatMs,
  formatNumber,
  normalizePreviewPayload,
  normalizeResourceName,
  percentile,
  perfSampleText,
  previewReportText,
  rateVital,
  rateVitalOrNull,
  summarizeFrameTimestamps,
  summarizeLongTasks,
  summarizeResources,
} from './metrics.ts';
import {
  PERF_MAX_EVENTS,
  clearPerfEvents,
  currentPerfRunId,
  emitPerfEvent,
  exportPerfJson,
  getPerfEvents,
  importPerfJson,
  latestPerfEvent,
  setPerfDebugEnabled,
  startPerfRun,
  subscribePerfEvents,
  withPerfSpan,
} from './bus.ts';
import { PERF_INCIDENT_KIND, buildPerfIncidentBundle, buildPerfSummary } from './report.ts';
import { PERF_PROBE_SCRIPT, injectPerfProbe } from './preview-probe.ts';
import { BRIDGE_SCRIPT } from '../bridge.ts';
import { injectBridge } from '../html.ts';
import type { PerfEvent, PerfSample, PerfSnapshot, PreviewPerfPayload, ResourceRecord } from './types.ts';

const SAMPLE_BASE: Omit<PerfSample, 'text'> = {
  at: 1000,
  visible: true,
  frames: 30,
  windowMs: 500,
  fps: 60,
  avgFrameMs: 16.7,
  p95FrameMs: 17,
  maxFrameMs: 33,
  droppedFrames: 0,
  jankFrames: 0,
  budgetPct: 102,
  heartbeatMs: 1.5,
  heartbeatAvgMs: 1,
  longTaskCount: 0,
  longTaskMs: 0,
  domNodes: 1234,
  heapUsedMiB: 42.4,
  heapTotalMiB: 50,
  heapLimitMiB: 2048,
  dpr: 2,
  viewportWidth: 1440,
  viewportHeight: 900,
};

const PREVIEW_PAYLOAD: PreviewPerfPayload = {
  ts: 1234,
  path: '/api/versions/v1/raw',
  title: '待办清单',
  fps: 60,
  frames: 30,
  windowMs: 500,
  avgFrameMs: 16.7,
  p95FrameMs: 17,
  maxFrameMs: 33,
  jankFrames: 0,
  heartbeatMs: 2,
  heartbeatAvgMs: 1,
  longTaskCount: 1,
  longTaskMs: 60,
  longTaskMaxMs: 60,
  errors: 1,
  domNodes: 120,
  heapUsedMiB: 12.5,
  ttfbMs: 10,
  fcpMs: 20,
  lcpMs: 30,
  cls: 0.01,
  loadMs: 40,
  resourceCount: 3,
  transferBytes: 5000,
  dpr: 1,
  viewportWidth: 390,
  viewportHeight: 844,
  visibility: 'visible',
};

test('summarizeFrameTimestamps: 帧率 / 帧间隔分位 / 60fps 预算 / 掉帧与长帧', () => {
  const stable: number[] = [];
  for (let i = 0; i < 30; i++) stable.push(i * (500 / 29));
  const stats = summarizeFrameTimestamps(stable, 500);
  assert.equal(stats.frames, 30);
  assert.equal(stats.fps, 60);
  assert.equal(stats.windowMs, 500);
  assert.ok(Math.abs(stats.avgFrameMs - 500 / 29) < 0.01);
  assert.ok(Math.abs(stats.p95FrameMs - 500 / 29) < 0.01);
  assert.ok(Math.abs(stats.budgetPct - (500 / 29 / FRAME_BUDGET_60_MS) * 100) < 0.01);
  assert.equal(stats.droppedFrames, 0);
  assert.equal(stats.jankFrames, 0);

  // 一帧卡了 72ms：计入掉帧与长帧
  const jank = summarizeFrameTimestamps([0, 16, 32, 48, 120], 500);
  assert.equal(jank.frames, 5);
  assert.equal(jank.maxFrameMs, 72);
  assert.equal(jank.droppedFrames, 1);
  assert.equal(jank.jankFrames, 1);
  assert.equal(jank.p95FrameMs, 72);

  const empty = summarizeFrameTimestamps([], 500);
  assert.equal(empty.fps, 0);
  assert.equal(empty.avgFrameMs, 0);
  assert.equal(empty.budgetPct, 0);
  const single = summarizeFrameTimestamps([10], 500);
  assert.equal(single.frames, 1);
  assert.equal(single.fps, 2);
  assert.equal(single.p95FrameMs, 0);
});

test('percentile: 最近秩法，越界输入夹紧', () => {
  const values = [10, 20, 30, 40];
  assert.equal(percentile(values, 0.5), 20);
  assert.equal(percentile(values, 0.95), 40);
  assert.equal(percentile(values, 1), 40);
  assert.equal(percentile(values, 2), 40);
  assert.equal(percentile(values, -1), 10);
  assert.equal(percentile([], 0.95), 0);
});

test('summarizeLongTasks / summarizeResources: 阻塞时间与慢资源 Top N', () => {
  const longTasks = summarizeLongTasks(
    [
      { startTime: 10, duration: 80 },
      { startTime: 200, duration: 40 },
      { startTime: 300, duration: 120, name: 'self' },
    ],
    2,
  );
  assert.equal(longTasks.count, 3);
  assert.equal(longTasks.totalMs, 240);
  assert.equal(longTasks.maxMs, 120);
  assert.equal(longTasks.blockingMs, 100);
  assert.equal(longTasks.recent.length, 2);
  assert.equal(longTasks.recent[0]?.duration, 40);

  const records: ResourceRecord[] = [
    { name: '/a.js', initiatorType: 'script', startTime: 10, durationMs: 120, transferBytes: 1000, decodedBytes: 3000 },
    { name: '/b.css', initiatorType: 'link', startTime: 20, durationMs: 40, transferBytes: 500, decodedBytes: 2000 },
    {
      name: '/a2.js',
      initiatorType: 'script',
      startTime: 30,
      durationMs: 300,
      transferBytes: 2000,
      decodedBytes: 6000,
    },
  ];
  const summary = summarizeResources(records, 2);
  assert.equal(summary.count, 3);
  assert.equal(summary.transferBytes, 3500);
  assert.equal(summary.decodedBytes, 11000);
  assert.equal(summary.slowest.length, 2);
  assert.equal(summary.slowest[0]?.name, '/a2.js');
  assert.equal(summary.byType[0]?.type, 'script');
  assert.equal(summary.byType[0]?.count, 2);
  assert.equal(summary.byType[0]?.transferBytes, 3000);
});

test('normalizeResourceName / 格式化函数', () => {
  assert.equal(
    normalizeResourceName('http://localhost:3000/api/projects?x=1', 'http://localhost:3000'),
    '/api/projects?x=1',
  );
  assert.equal(
    normalizeResourceName('https://cdn.example.com/lib/x.js', 'http://localhost:3000'),
    'cdn.example.com/lib/x.js',
  );
  assert.equal(normalizeResourceName('data:image/png;base64,xxxx'), 'data:…');
  const long = normalizeResourceName('https://cdn.example.com/' + 'a'.repeat(200), 'http://localhost:3000', 40);
  assert.equal(long.length, 40);
  assert.ok(long.endsWith('…'));

  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(1024 * 1024), '1.00 MB');
  assert.equal(formatBytes(null), '—');
  assert.equal(formatMs(16.667), '16.7 ms');
  assert.equal(formatMs(120), '120 ms');
  assert.equal(formatMs(1500), '1.50 s');
  assert.equal(formatMs(undefined), '—');
  assert.equal(formatNumber(1234567), '1,234,567');
});

test('Core Web Vitals 评级阈值', () => {
  assert.equal(rateVital('lcp', 2500), 'good');
  assert.equal(rateVital('lcp', 3000), 'needs-improvement');
  assert.equal(rateVital('lcp', 5000), 'poor');
  assert.equal(rateVital('cls', 0.05), 'good');
  assert.equal(rateVital('cls', 0.2), 'needs-improvement');
  assert.equal(rateVital('cls', 0.3), 'poor');
  assert.equal(rateVital('inp', 100), 'good');
  assert.equal(rateVital('inp', 300), 'needs-improvement');
  assert.equal(rateVital('inp', 800), 'poor');
  assert.equal(rateVital('fcp', 1000), 'good');
  assert.equal(rateVital('ttfb', 1000), 'needs-improvement');
  assert.equal(rateVital('ttfb', 2000), 'poor');
  assert.equal(rateVitalOrNull('inp', null), null);
  assert.equal(rateVitalOrNull('lcp', 1000), 'good');
});

test('preview payload: 校验不可信 postMessage 载荷，生成报告文本', () => {
  const parsed = normalizePreviewPayload(PREVIEW_PAYLOAD);
  assert.ok(parsed);
  assert.equal(parsed?.path, PREVIEW_PAYLOAD.path);
  assert.equal(parsed?.heapUsedMiB, 12.5);
  assert.equal(normalizePreviewPayload(null), null);
  assert.equal(normalizePreviewPayload('xx'), null);
  assert.equal(normalizePreviewPayload({ path: '/x' }), null);
  const minimal = normalizePreviewPayload({ ts: 1, path: '/x', dpr: 0, fps: -5, heapUsedMiB: -1 });
  assert.ok(minimal);
  assert.equal(minimal?.dpr, 1);
  assert.equal(minimal?.fps, 0);
  assert.equal(minimal?.heapUsedMiB, null);
  assert.equal(minimal?.visibility, 'visible');

  const report = buildPreviewReport(PREVIEW_PAYLOAD, 999);
  assert.equal(report.receivedAt, 999);
  assert.ok(report.text.includes('preview /api/versions/v1/raw'));
  assert.ok(report.text.includes('60 fps'));
  assert.ok(report.text.includes('errors 1'));
  assert.ok(previewReportText({ ...PREVIEW_PAYLOAD, visibility: 'hidden' }).includes('paused(hidden)'));
});

test('perfSampleText: 单行采样文本包含帧率 / 预算 / 内存 / 视口', () => {
  const text = perfSampleText(SAMPLE_BASE);
  assert.ok(text.includes('60 fps'));
  assert.ok(text.includes('budget 102%'));
  assert.ok(text.includes('heap 42MiB'));
  assert.ok(text.includes('dom 1234'));
  assert.ok(text.includes('dpr 2.00'));
  assert.ok(text.includes('1440x900'));
  assert.ok(perfSampleText({ ...SAMPLE_BASE, visible: false }).includes('paused(hidden)'));
});

test('perf bus: 默认关闭零副作用；开启后记录 / 订阅 / 环上限 / 最新查询', () => {
  setPerfDebugEnabled(false);
  clearPerfEvents();
  assert.equal(emitPerfEvent({ channel: 'perf', name: 'x', status: 'info' }), undefined);
  assert.equal(getPerfEvents().length, 0);

  setPerfDebugEnabled(true);
  const runId = startPerfRun('t');
  assert.equal(currentPerfRunId(), runId);
  const seen: PerfEvent[] = [];
  const off = subscribePerfEvents((event) => seen.push(event));
  const event = emitPerfEvent({ channel: 'network', name: 'fetch', status: 'ok', durMs: 12, data: { url: '/api/x' } });
  assert.ok(event);
  assert.equal(event?.runId, runId);
  assert.equal(event?.id, `${runId}:1`);
  assert.equal(seen.length, 1);
  off();
  emitPerfEvent({ channel: 'perf', name: 'late', status: 'info' });
  assert.equal(seen.length, 1);
  assert.equal(latestPerfEvent((e) => e.name === 'late')?.channel, 'perf');

  for (let i = 0; i < PERF_MAX_EVENTS + 20; i++) {
    emitPerfEvent({ channel: 'perf', name: `e${i}`, status: 'info' });
  }
  assert.equal(getPerfEvents().length, PERF_MAX_EVENTS);
  assert.ok(latestPerfEvent((e) => e.name === `e${PERF_MAX_EVENTS + 19}`));

  setPerfDebugEnabled(false);
  assert.equal(emitPerfEvent({ channel: 'perf', name: 'off', status: 'info' }), undefined);
  clearPerfEvents();
});

test('perf bus: withPerfSpan 记录耗时与错误，export / import 往返并校验脏数据', async () => {
  setPerfDebugEnabled(true);
  startPerfRun('span');
  const value = await withPerfSpan('stream', 'job', async () => 42, { id: 1 });
  assert.equal(value, 42);
  await assert.rejects(
    withPerfSpan('stream', 'bad', async () => {
      throw new Error('boom');
    }),
    /boom/,
  );
  const bad = latestPerfEvent((e) => e.name === 'bad' && e.status === 'error');
  assert.ok(bad);
  assert.equal(bad?.data?.message, 'boom');
  assert.equal(typeof bad?.durMs, 'number');

  const json = exportPerfJson();
  const exported = JSON.parse(json) as { version: number; events: PerfEvent[]; runId: string };
  assert.equal(exported.version, 1);
  assert.equal(exported.events.length, 5);
  clearPerfEvents();
  assert.equal(getPerfEvents().length, 0);
  const imported = importPerfJson(json);
  assert.equal(imported.length, 5);
  assert.equal(getPerfEvents().length, 5);

  const loose = importPerfJson(
    JSON.stringify({
      events: [
        { channel: 'perf', name: 'loose' },
        { channel: 'nope', name: 'drop' },
        null,
        { channel: 'error', name: 'bad-status', status: 'weird', at: 'x' },
      ],
    }),
  );
  assert.equal(loose.length, 2);
  assert.equal(loose[0]?.name, 'loose');
  assert.equal(loose[0]?.status, 'info');
  assert.equal(loose[0]?.runId.length > 0, true);
  assert.equal(loose[1]?.status, 'info');
  assert.equal(typeof loose[1]?.at, 'number');
  assert.throws(() => importPerfJson('{}'), /缺少 events/);
  assert.throws(() => importPerfJson('not json'));

  setPerfDebugEnabled(false);
  clearPerfEvents();
});

function buildSnapshot(): PerfSnapshot {
  return {
    startedAt: 1000,
    sample: { ...SAMPLE_BASE, text: perfSampleText(SAMPLE_BASE) },
    vitals: {
      ...createInitialVitals(),
      ttfbMs: 120,
      fcpMs: 420,
      lcpMs: 812,
      lcpElement: 'h1#hero',
      cls: 0.012,
      inpMs: 64,
      interactionCount: 3,
      domContentLoadedMs: 350,
      loadMs: 900,
      transferBytes: 1500,
    },
    longTasks: summarizeLongTasks([{ startTime: 100, duration: 80 }]),
    resources: summarizeResources([
      {
        name: '/app.js',
        initiatorType: 'script',
        startTime: 1,
        durationMs: 120,
        transferBytes: 1000,
        decodedBytes: 3000,
      },
    ]),
    preview: buildPreviewReport(PREVIEW_PAYLOAD, 5000),
    environment: {
      url: 'http://localhost:3000/project/p1',
      userAgent: 'UA',
      viewport: { width: 1440, height: 900, dpr: 1 },
      language: 'zh-CN',
      visibility: 'visible',
      focused: true,
      hardwareConcurrency: 8,
      deviceMemoryGiB: 8,
    },
    errorCount: 0,
    activeStreams: 0,
  };
}

const SAMPLE_EVENTS: PerfEvent[] = [
  { id: 'r:0', runId: 'r', at: 1000, channel: 'debug', name: 'run-start', status: 'info' },
  { id: 'r:1', runId: 'r', at: 1100, channel: 'perf', name: 'frame', status: 'info', data: { fps: 60 } },
  {
    id: 'r:2',
    runId: 'r',
    at: 1200,
    channel: 'error',
    name: 'runtime-error',
    status: 'error',
    data: { message: 'boom' },
  },
];

test('incident bundle: 默认剔除 frame 采样、截断保留最新、摘要包含关键现场', () => {
  const snapshot = buildSnapshot();
  const bundle = buildPerfIncidentBundle({
    events: SAMPLE_EVENTS,
    runId: 'r',
    snapshot,
    context: { route: '/project/p1' },
    exportedAt: 2000,
  });
  assert.equal(bundle.kind, PERF_INCIDENT_KIND);
  assert.equal(bundle.schemaVersion, 1);
  assert.equal(bundle.events.length, 2);
  assert.equal(bundle.eventStats.total, 3);
  assert.equal(bundle.eventStats.included, 2);
  assert.equal(bundle.eventStats.framesOmitted, 1);
  assert.equal(bundle.eventStats.capped, false);
  assert.ok(bundle.summary.startsWith('Nucleus 前端性能事故包 · r'));
  assert.ok(bundle.summary.includes('60 fps'));
  assert.ok(bundle.summary.includes('LCP 812 ms'));
  assert.ok(bundle.summary.includes('CLS 0.012'));
  assert.ok(bundle.summary.includes('预览 iframe: preview /api/versions/v1/raw'));
  assert.ok(bundle.summary.includes('runtime-error(error)'));
  assert.ok(bundle.summary.includes('CPU 8 核'));
  assert.ok(bundle.summary.includes('"route":"/project/p1"'));

  const withFrames = buildPerfIncidentBundle({
    events: SAMPLE_EVENTS,
    runId: 'r',
    snapshot,
    includeFrames: true,
    exportedAt: 2000,
  });
  assert.equal(withFrames.events.length, 3);
  assert.equal(withFrames.eventStats.framesOmitted, 0);

  const capped = buildPerfIncidentBundle({
    events: SAMPLE_EVENTS,
    runId: 'r',
    snapshot,
    maxEvents: 1,
    exportedAt: 2000,
  });
  assert.equal(capped.events.length, 1);
  assert.equal(capped.eventStats.capped, true);
  assert.equal(capped.events[0]?.id, 'r:2');

  const emptySnapshot: PerfSnapshot = {
    ...snapshot,
    sample: null,
    vitals: createInitialVitals(),
    longTasks: summarizeLongTasks([]),
    resources: summarizeResources([]),
    preview: null,
    environment: null,
  };
  const summary = buildPerfSummary({ exportedAt: 0, runId: 'x', snapshot: emptySnapshot, context: null, events: [] });
  assert.ok(summary.includes('等待首个采样窗口'));
  assert.ok(summary.includes('预览 iframe: 无'));
  assert.ok(summary.includes('最近事件: 无'));
});

test('preview probe: 脚本可注入且无 </script> 终止符；与 bridge 共存且幂等', () => {
  const html = '<!doctype html><html><head><title>t</title></head><body><h1>hi</h1></body></html>';
  assert.ok(!PERF_PROBE_SCRIPT.includes('</script>'));
  assert.ok(PERF_PROBE_SCRIPT.includes('perf-report'));
  assert.ok(!PERF_PROBE_SCRIPT.includes('${'));
  const injected = injectPerfProbe(html);
  assert.match(injected, /<head>\s*<script data-atoms-perf="1">/);
  assert.equal(injected.match(/data-atoms-perf/g)?.length, 1);
  assert.ok(injected.includes('<h1>hi</h1>'));
  assert.equal(injectPerfProbe(injected), injected);

  const noHead = injectPerfProbe('<html><body><p>x</p></body></html>');
  assert.match(noHead, /<head><script data-atoms-perf="1">/);
  const fragment = injectPerfProbe('<p>x</p>');
  assert.ok(fragment.startsWith('<script data-atoms-perf="1">'));

  // raw 路由同款顺序：先 bridge 再 perf，两个标记都在
  const combined = injectPerfProbe(injectBridge(html, BRIDGE_SCRIPT));
  assert.equal(combined.match(/data-atoms-bridge/g)?.length, 1);
  assert.equal(combined.match(/data-atoms-perf/g)?.length, 1);
});
