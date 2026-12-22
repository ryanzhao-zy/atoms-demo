import type { AnalyticsReport } from '@/lib/analytics/core';
import { TOKEN_ACTION_LABELS } from '@/lib/analytics/core';
import { cn } from '@/lib/client-utils';

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('zh-CN');
}

/** 消费 token 动作的 PV / UV 表（极简：只展示 5 类动作 × 今日 / 区间 / 累计） */
export default function AdminAnalytics({ report, dimmed }: { report: AnalyticsReport; dimmed?: boolean }) {
  return (
    <div
      className={cn(
        'overflow-x-auto rounded-2xl border border-line bg-panel',
        dimmed && 'opacity-60 transition-opacity',
      )}
      data-testid="analytics-actions-table"
    >
      <table className="w-full min-w-[720px] text-left text-xs">
        <thead className="border-b border-line text-[10px] uppercase tracking-wider text-dim">
          <tr>
            <th className="px-3 py-2.5 font-medium">消费 Token 的动作</th>
            <th className="px-3 py-2.5 text-right font-medium">今日 PV</th>
            <th className="px-3 py-2.5 text-right font-medium">今日 UV</th>
            <th className="px-3 py-2.5 text-right font-medium">近 {report.days} 天 PV</th>
            <th className="px-3 py-2.5 text-right font-medium">近 {report.days} 天 UV</th>
            <th className="px-3 py-2.5 text-right font-medium">累计 PV</th>
            <th className="px-3 py-2.5 text-right font-medium">累计 UV</th>
          </tr>
        </thead>
        <tbody className="font-mono tabular-nums">
          {report.actions.map((row) => (
            <tr key={row.action} className="border-b border-line/60" data-testid={`analytics-action-${row.action}`}>
              <td className="px-3 py-2 font-sans text-ink">
                {TOKEN_ACTION_LABELS[row.action]}
                <span className="ml-2 font-mono text-[10px] text-dim">{row.action}</span>
              </td>
              <td className="px-3 py-2 text-right text-ink" data-testid={`analytics-${row.action}-today-pv`}>
                {fmtInt(row.today.pv)}
              </td>
              <td className="px-3 py-2 text-right text-muted" data-testid={`analytics-${row.action}-today-uv`}>
                {fmtInt(row.today.uv)}
              </td>
              <td className="px-3 py-2 text-right text-ink" data-testid={`analytics-${row.action}-range-pv`}>
                {fmtInt(row.range.pv)}
              </td>
              <td className="px-3 py-2 text-right text-muted" data-testid={`analytics-${row.action}-range-uv`}>
                {fmtInt(row.range.uv)}
              </td>
              <td className="px-3 py-2 text-right text-ink">{fmtInt(row.total.pv)}</td>
              <td className="px-3 py-2 text-right text-muted">{fmtInt(row.total.uv)}</td>
            </tr>
          ))}
          <tr className="bg-panel-2/60" data-testid="analytics-action-total">
            <td className="px-3 py-2 font-sans text-muted">合计（UV 跨动作去重）</td>
            <td className="px-3 py-2 text-right text-ink">{fmtInt(report.total.today.pv)}</td>
            <td className="px-3 py-2 text-right text-muted">{fmtInt(report.total.today.uv)}</td>
            <td className="px-3 py-2 text-right text-ink">{fmtInt(report.total.range.pv)}</td>
            <td className="px-3 py-2 text-right text-muted">{fmtInt(report.total.range.uv)}</td>
            <td className="px-3 py-2 text-right text-ink">{fmtInt(report.total.total.pv)}</td>
            <td className="px-3 py-2 text-right text-muted">{fmtInt(report.total.total.uv)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
