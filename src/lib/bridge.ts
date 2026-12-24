/**
 * 注入到每个预览文档 <head> 中的桥接脚本（纯 ES5，无外部依赖）。
 * 职责：
 *  1. 捕获未处理异常 / Promise rejection / console.error，postMessage 给宿主页面（驱动自愈闭环）
 *  2. 通知宿主 ready + 文档标题
 * 注意：预览 iframe 与宿主页面跨 origin（dev: localhost <-> 127.0.0.1；线上: 双域名），
 * 所以 postMessage 使用 '*'，宿主侧用 event.source === iframe.contentWindow 校验来源。
 */
export const BRIDGE_SCRIPT = String.raw`
(function () {
  try {
    var P = window.parent;
    if (!P || P === window) return;
    function send(msg) {
      try { msg.__atoms = 1; P.postMessage(msg, '*'); } catch (e) {}
    }
    function describe(v) {
      if (v instanceof Error) return { name: v.name || 'Error', message: String(v.message || v), stack: String(v.stack || '') };
      if (typeof v === 'string') return { message: v, stack: '' };
      if (v && typeof v === 'object') {
        var m = v.message !== undefined ? String(v.message) : '';
        var s = v.stack !== undefined ? String(v.stack) : '';
        if (!m) { try { m = JSON.stringify(v); } catch (e) { m = String(v); } }
        return { name: v.name ? String(v.name) : 'Error', message: m, stack: s };
      }
      return { message: String(v), stack: '' };
    }
    window.addEventListener('error', function (e) {
      var t = e && e.target;
      if (t && t !== window && t.tagName) {
        var url = t.src || t.href || '';
        if (!url || url === 'about:blank') return;
        send({ __atoms: 1, type: 'runtime-error', payload: { name: 'ResourceError', message: '资源加载失败: ' + t.tagName + ' ' + url, stack: '' } });
        return;
      }
      var info = e && e.error ? describe(e.error) : { name: 'Error', message: (e && e.message) || 'Script error', stack: [e && e.filename, e && e.lineno, e && e.colno].join(':') };
      send({ __atoms: 1, type: 'runtime-error', payload: info });
    }, true);
    window.addEventListener('unhandledrejection', function (e) {
      var info = describe(e && e.reason);
      if (!info.message) info.message = 'Unhandled promise rejection';
      send({ __atoms: 1, type: 'runtime-error', payload: info });
    });
    var origError = console.error;
    console.error = function () {
      try {
        var parts = [];
        for (var i = 0; i < arguments.length; i++) {
          var a = arguments[i];
          parts.push(a instanceof Error ? (a.stack || a.message) : (typeof a === 'string' ? a : describe(a).message));
        }
        send({ __atoms: 1, type: 'console-error', payload: { message: parts.join(' ').slice(0, 2000) } });
      } catch (e) {}
      if (origError) origError.apply(console, arguments);
    };
    var announce = function () { send({ __atoms: 1, type: 'ready', title: String(document.title || '') }); };
    if (document.readyState === 'complete' || document.readyState === 'interactive') setTimeout(announce, 0);
    else window.addEventListener('DOMContentLoaded', announce);

    // ── 布局几何采样（只量不算：判定口径在 src/lib/layout-check.ts，宿主与 eval 共用）──────
    // 两次采样：入场动画 / 过渡结束后再量一次，宿主取最后一次，避免把 transition 中间态当成错位。
    var sampleLayout = function () {
      try {
        var de = document.documentElement;
        var vw = window.innerWidth || de.clientWidth || 0;
        var vh = window.innerHeight || de.clientHeight || 0;
        if (!vw || !vh) return;
        var sw = Math.max(de.scrollWidth || 0, vw);
        var sh = Math.max(de.scrollHeight || 0, vh);
        var out = { viewport: { w: vw, h: vh }, scroll: { w: sw, h: sh }, grids: [], overlays: [], controls: [] };
        var all = de.querySelectorAll('*');
        var n = all.length > 600 ? 600 : all.length;
        var shown = function (cs) {
          return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
        };
        for (var i = 0; i < n; i++) {
          var el = all[i];
          var cs, r;
          try {
            cs = getComputedStyle(el);
            r = el.getBoundingClientRect();
          } catch (e1) {
            continue;
          }
          if (!r || r.width < 2 || r.height < 2) continue;
          if (cs.display === 'grid' && out.grids.length < 8) {
            var gapRaw = cs.columnGap && cs.columnGap !== 'normal' ? cs.columnGap : cs.gap;
            var g = parseFloat(gapRaw || '0') || 0;
            var kids = el.children;
            var items = [];
            for (var j = 0; j < kids.length && items.length < 24; j++) {
              var kr = kids[j].getBoundingClientRect();
              if (kr.width > 8 && kr.height > 8) {
                items.push({ x: Math.round(kr.left), y: Math.round(kr.top), w: Math.round(kr.width), h: Math.round(kr.height) });
              }
            }
            if (items.length >= 4) out.grids.push({ gap: g, items: items });
          }
          if (
            cs.position === 'absolute' &&
            r.width > 10 &&
            r.height > 10 &&
            shown(cs) &&
            out.overlays.length < 48
          ) {
            out.overlays.push({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
          }
          var tg = el.tagName;
          var isControl =
            tg === 'BUTTON' || tg === 'SELECT' || tg === 'TEXTAREA' || (tg === 'INPUT' && el.type !== 'hidden' && el.type !== 'file');
          if (isControl && shown(cs) && out.controls.length < 48) {
            // 「够得着」= 落在文档版面内（需要滚动才看到的不算坏）；跑到负坐标或超出滚动宽度才是真丢了
            var reachable = r.right > 0 && r.bottom > 0 && r.left < sw && r.top < sh && r.width >= 4 && r.height >= 4;
            out.controls.push({
              x: Math.round(r.left),
              y: Math.round(r.top),
              w: Math.round(r.width),
              h: Math.round(r.height),
              visible: reachable,
            });
          }
        }
        send({ __atoms: 1, type: 'layout-geometry', payload: out });
      } catch (e2) {}
    };
    setTimeout(sampleLayout, 700);
    setTimeout(sampleLayout, 1800);
  } catch (e) {}
})();
`;
