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
  } catch (e) {}
})();
`;
