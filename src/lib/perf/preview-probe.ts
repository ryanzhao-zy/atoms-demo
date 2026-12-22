/**
 * 注入到预览 iframe 的性能探针（纯 ES5，无外部依赖）。
 *
 * 预览 iframe 与宿主页面跨 origin（dev: localhost <-> 127.0.0.1；线上: 双域名），
 * 宿主读不到 iframe 的 Performance API，只能由 iframe 内探针通过 postMessage
 * 每 0.5s 上报一帧窗口采样（{ __atoms: 1, type: 'perf-report', payload }）。
 *
 * 仅在 raw 路由带 `perf=1` 时注入（由 PERF_CONSOLE_AVAILABLE 控制），
 * 干净源码（bridge=0 且无 perf）与隐藏的运行时探测 iframe 不受影响。
 */
export const PERF_PROBE_SCRIPT = String.raw`
(function () {
  try {
    var P = window.parent;
    if (!P || P === window) return;
    if (window.__atomsPerfProbe) return;
    window.__atomsPerfProbe = true;
    var WINDOW_MS = 500;
    var frames = [];
    var longTaskCount = 0;
    var longTaskMs = 0;
    var longTaskMaxMs = 0;
    var errors = 0;
    var cls = 0;
    var lcpMs = null;
    var fcpMs = null;
    var rafId = 0;
    var observers = [];
    var timers = [];
    var hbLast = 0;
    var hbMax = 0;
    var hbSum = 0;
    var hbN = 0;
    function now() {
      return window.performance && performance.now ? performance.now() : Date.now();
    }
    function send(payload) {
      try { P.postMessage({ __atoms: 1, type: 'perf-report', payload: payload }, '*'); } catch (e) {}
    }
    function ignore(msg) { return /ResizeObserver loop/i.test(String(msg || '')); }
    function onErr(e) {
      var msg = e && e.message ? String(e.message) : 'Script error';
      if (ignore(msg)) return;
      errors += 1;
    }
    function onRej(e) {
      var r = e && e.reason;
      var msg = r && r.message ? String(r.message) : String(r || '');
      if (ignore(msg)) return;
      errors += 1;
    }
    window.addEventListener('error', onErr, true);
    window.addEventListener('unhandledrejection', onRej, true);
    if (typeof PerformanceObserver !== 'undefined') {
      function observe(type, cb) {
        try {
          var obs = new PerformanceObserver(function (list) { cb(list.getEntries()); });
          obs.observe({ type: type, buffered: true });
          observers.push(obs);
        } catch (e) {}
      }
      observe('longtask', function (entries) {
        for (var i = 0; i < entries.length; i++) {
          var d = entries[i].duration;
          if (typeof d === 'number' && d > 0) {
            longTaskCount += 1;
            longTaskMs += d;
            if (d > longTaskMaxMs) longTaskMaxMs = d;
          }
        }
      });
      observe('layout-shift', function (entries) {
        for (var i = 0; i < entries.length; i++) {
          var e = entries[i];
          if (!e.hadRecentInput && typeof e.value === 'number') cls += e.value;
        }
      });
      observe('largest-contentful-paint', function (entries) {
        for (var i = 0; i < entries.length; i++) {
          if (typeof entries[i].startTime === 'number') lcpMs = entries[i].startTime;
        }
      });
      observe('paint', function (entries) {
        for (var i = 0; i < entries.length; i++) {
          if (entries[i].name === 'first-contentful-paint') fcpMs = entries[i].startTime;
        }
      });
    }
    function nav() {
      var out = { ttfbMs: null, loadMs: null };
      try {
        var list = performance.getEntriesByType ? performance.getEntriesByType('navigation') : [];
        var n = list && list.length ? list[0] : null;
        if (n) {
          var start = n.startTime || 0;
          if (typeof n.responseStart === 'number' && n.responseStart > 0) out.ttfbMs = Math.max(0, n.responseStart - start);
          if (typeof n.loadEventEnd === 'number' && n.loadEventEnd > 0) out.loadMs = Math.max(0, n.loadEventEnd - start);
          return out;
        }
        if (performance.timing && performance.timing.responseStart > 0) {
          out.ttfbMs = performance.timing.responseStart - performance.timing.navigationStart;
          if (performance.timing.loadEventEnd > 0) out.loadMs = performance.timing.loadEventEnd - performance.timing.navigationStart;
        }
      } catch (e) {}
      return out;
    }
    function p95(arr) {
      if (!arr.length) return 0;
      var s = arr.slice().sort(function (a, b) { return a - b; });
      var idx = Math.ceil(0.95 * s.length) - 1;
      if (idx < 0) idx = 0;
      if (idx > s.length - 1) idx = s.length - 1;
      return s[idx];
    }
    function heapMiB() {
      try {
        var m = performance.memory;
        if (m && typeof m.usedJSHeapSize === 'number') return m.usedJSHeapSize / 1048576;
      } catch (e) {}
      return null;
    }
    function loop(ts) {
      frames.push(typeof ts === 'number' ? ts : now());
      rafId = requestAnimationFrame(loop);
    }
    function start() {
      if (!rafId && document.visibilityState !== 'hidden') rafId = requestAnimationFrame(loop);
    }
    function stopLoop() {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    }
    document.addEventListener('visibilitychange', function () {
      frames = [];
      hbLast = now(); hbMax = 0; hbSum = 0; hbN = 0;
      if (document.visibilityState === 'hidden') stopLoop(); else start();
    });
    function report() {
      if (document.visibilityState === 'hidden') { frames = []; return; }
      var intervals = [];
      for (var i = 1; i < frames.length; i++) {
        var d = frames[i] - frames[i - 1];
        if (d > 0) intervals.push(d);
      }
      var framesCount = frames.length;
      var avg = 0;
      if (intervals.length) {
        var sum = 0;
        for (var s = 0; s < intervals.length; s++) sum += intervals[s];
        avg = sum / intervals.length;
      }
      var p95ms = p95(intervals);
      var maxMs = intervals.length ? Math.max.apply(null, intervals) : 0;
      var jank = 0;
      for (var j = 0; j < intervals.length; j++) if (intervals[j] > 50) jank += 1;
      var fps = Math.round((framesCount * 1000) / WINDOW_MS);
      var n = nav();
      var resCount = 0;
      var transfer = 0;
      try {
        var entries = performance.getEntriesByType ? performance.getEntriesByType('resource') : [];
        resCount = entries.length;
        for (var k = 0; k < entries.length; k++) {
          var size = entries[k].transferSize;
          if (typeof size === 'number' && size > 0) transfer += size;
        }
      } catch (e) {}
      var heap = heapMiB();
      send({
        ts: Date.now(),
        path: String(location.pathname || ''),
        title: String(document.title || ''),
        fps: fps,
        frames: framesCount,
        windowMs: WINDOW_MS,
        avgFrameMs: Math.round(avg * 100) / 100,
        p95FrameMs: Math.round(p95ms * 100) / 100,
        maxFrameMs: Math.round(maxMs * 100) / 100,
        jankFrames: jank,
        heartbeatMs: Math.round(hbMax * 10) / 10,
        heartbeatAvgMs: hbN ? Math.round((hbSum / hbN) * 10) / 10 : 0,
        longTaskCount: longTaskCount,
        longTaskMs: Math.round(longTaskMs),
        longTaskMaxMs: Math.round(longTaskMaxMs),
        errors: errors,
        domNodes: document.getElementsByTagName('*').length,
        heapUsedMiB: heap == null ? null : Math.round(heap * 10) / 10,
        ttfbMs: n.ttfbMs,
        fcpMs: fcpMs,
        lcpMs: lcpMs,
        cls: Math.round(cls * 1000) / 1000,
        loadMs: n.loadMs,
        resourceCount: resCount,
        transferBytes: transfer,
        dpr: window.devicePixelRatio || 1,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        visibility: String(document.visibilityState || 'visible')
      });
      frames = [];
      hbMax = 0; hbSum = 0; hbN = 0;
      hbLast = now();
    }
    start();
    hbLast = now();
    timers.push(setInterval(function () {
      if (document.visibilityState === 'hidden') { hbLast = now(); return; }
      var t = now();
      var lag = t - hbLast - 200;
      if (lag > 0 && lag < 5000) { hbSum += lag; hbN += 1; if (lag > hbMax) hbMax = lag; }
      hbLast = t;
    }, 200));
    timers.push(setInterval(report, WINDOW_MS));
  } catch (e) {}
})();
`;

/** 把性能探针注入到 <head> 之后（幂等：已有 data-atoms-perf 标记时原样返回） */
export function injectPerfProbe(html: string): string {
  if (html.includes('data-atoms-perf="1"')) return html;
  const tag = `<script data-atoms-perf="1">${PERF_PROBE_SCRIPT}</script>`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (open) => `${open}\n${tag}`);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html[^>]*>/i, (open) => `${open}\n<head>${tag}</head>`);
  }
  return tag + html;
}
