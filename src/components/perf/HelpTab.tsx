'use client';

import { Section } from './shared';

/** 内置帮助页：只教三个动作 + 按现象找 Tab，不展开高级概念 */
export default function HelpTab({ onOpenTab }: { onOpenTab?: (id: string) => void }) {
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-accent/30 bg-accent/10 p-3 text-[11px] leading-5 text-ink">
        <p className="font-medium text-accent-2">Web 性能调试是「黑匣子」，不是操作台。</p>
        <p className="mt-1 text-muted">
          页面加载后它已经在采样事件与指标；遇到卡顿再打开，不需要提前设置。生产构建默认关闭，开发环境或
          NEXT_PUBLIC_NUCLEUS_PERF=1 时可用。
        </p>
      </div>

      <Section title="30 秒上手">
        <ol className="ml-4 list-decimal space-y-1 text-[11px] leading-5 text-muted">
          <li>正常操作，复现一次问题（流式生成 / 切换版本 / 刷新预览 / 切换桌面与手机视图）。</li>
          <li>看「性能」Tab：实时帧率、帧预算、长任务、Core Web Vitals 与预览 iframe 指标。</li>
          <li>切到「事件」Tab，点「事故包」，把复制到的 JSON 粘贴到工单或群里。</li>
        </ol>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onOpenTab?.('perf')}
            className="rounded-md border border-accent/40 px-2 py-0.5 text-[11px] text-accent-2 transition hover:bg-accent/15"
          >
            去「性能」
          </button>
          <button
            type="button"
            onClick={() => onOpenTab?.('events')}
            className="rounded-md border border-line-2 px-2 py-0.5 text-[11px] text-muted transition hover:bg-panel-3 hover:text-ink"
          >
            去「事件」复制事故包
          </button>
        </div>
      </Section>

      <Section title="按现象找 Tab">
        <div className="overflow-x-auto">
          <table className="w-full text-[10px] leading-4">
            <thead>
              <tr className="border-b border-line text-left text-dim">
                <th className="py-1 pr-2 font-normal">现象</th>
                <th className="py-1 pr-2 font-normal">先看</th>
                <th className="py-1 font-normal">关注</th>
              </tr>
            </thead>
            <tbody className="text-muted">
              <tr className="border-b border-line/60">
                <td className="py-1 pr-2">页面掉帧 / 点击无响应 / 滚动卡</td>
                <td className="py-1 pr-2 font-mono text-ink">性能</td>
                <td className="py-1 text-dim">FPS / p95 帧间隔 / 心跳延迟 / 长任务 / INP≈</td>
              </tr>
              <tr className="border-b border-line/60">
                <td className="py-1 pr-2">首屏慢 / 白屏久</td>
                <td className="py-1 pr-2 font-mono text-ink">性能</td>
                <td className="py-1 text-dim">TTFB / FCP / LCP / 慢资源 Top 5</td>
              </tr>
              <tr className="border-b border-line/60">
                <td className="py-1 pr-2">生成的应用本身卡顿 / 报错</td>
                <td className="py-1 pr-2 font-mono text-ink">性能 · 预览 iframe</td>
                <td className="py-1 text-dim">预览 FPS / 长任务 / 运行错误 / load / DOM 节点</td>
              </tr>
              <tr className="border-b border-line/60">
                <td className="py-1 pr-2">流式接口慢 / 卡在首字</td>
                <td className="py-1 pr-2 font-mono text-ink">事件（stream）</td>
                <td className="py-1 text-dim">sse 总耗时 / firstEventMs（首事件）/ events 数</td>
              </tr>
              <tr className="border-b border-line/60">
                <td className="py-1 pr-2">接口慢 / 失败</td>
                <td className="py-1 pr-2 font-mono text-ink">事件（network）</td>
                <td className="py-1 text-dim">fetch 耗时 / status / url</td>
              </tr>
              <tr className="border-b border-line/60">
                <td className="py-1 pr-2">内存涨 / DOM 越来越多</td>
                <td className="py-1 pr-2 font-mono text-ink">性能</td>
                <td className="py-1 text-dim">JS heap / DOM 节点数</td>
              </tr>
              <tr>
                <td className="py-1 pr-2">页面报错</td>
                <td className="py-1 pr-2 font-mono text-ink">事件（error）</td>
                <td className="py-1 text-dim">runtime-error / console-error / unhandled-rejection</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="入口与快捷方式">
        <ul className="ml-4 list-disc space-y-1 text-[11px] leading-5 text-muted">
          <li>
            <span className="font-mono text-ink">Ctrl/⌘ + Shift + D</span> 开关面板；
            <span className="font-mono text-ink">ESC</span> 关闭。
          </li>
          <li>
            页面地址加 <span className="font-mono text-ink">?perf=1</span> 打开面板，
            <span className="font-mono text-ink">?perf=events</span> 直达指定 Tab。
          </li>
          <li>支持浮窗 / 停靠右侧 / 收起 / 拖拽 / 缩放，布局与开关持久化在 localStorage。</li>
          <li>
            控制台 API：<span className="font-mono text-ink">window.__NUCLEUS_PERF__</span>（getPerfEvents /
            exportPerfJson / importPerfJson / startPerfRun / clearPerfEvents / emitPerfEvent）。
          </li>
        </ul>
      </Section>

      <Section title="口径说明">
        <ul className="ml-4 list-disc space-y-1 text-[11px] leading-5 text-dim">
          <li>FPS / 帧间隔来自 rAF 回调间隔（浏览器合成帧率），标签页隐藏时自动暂停。</li>
          <li>主线程心跳 = 250ms 定时器的实际延迟，用来代理主线程阻塞；长任务依赖 longtask（Chromium）。</li>
          <li>INP 用 Event Timing 的 interactionId 分组最大延迟近似；CLS 忽略 hadRecentInput 的布局偏移。</li>
          <li>
            预览 iframe 探针只注入到带 perf=1 的可见预览（工作台 / 发布页），隐藏的运行时探测 iframe
            与「查看源码」不受影响。
          </li>
        </ul>
      </Section>
    </div>
  );
}
