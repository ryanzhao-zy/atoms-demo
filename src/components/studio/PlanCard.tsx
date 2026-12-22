'use client';

import { Check, Plus, RotateCw, Sparkles, X } from 'lucide-react';
import type { PlanDTO } from '@/lib/types';
import {
  addPlanFeatureRow,
  planApproveLabel,
  planFeatureRows,
  planStatusLabel,
  removePlanFeatureRow,
  setPlanFeatureRow,
  type PlanCardStatus,
  type PlanDraft,
} from '@/lib/view/planCard';
import { AgentBadge } from '@/components/agent/AgentBadge';
import { cn } from '@/lib/client-utils';

const FIELD_CLASS =
  'mt-1 w-full rounded-lg border border-line bg-bg/60 px-2.5 py-1.5 text-ink outline-none transition-colors placeholder:text-dim focus:border-accent/60 disabled:opacity-60';

function statusTone(status: string): string {
  switch (status) {
    case 'editing':
      return 'border-warn/30 bg-warn/10 text-warn';
    case 'approved':
    case 'edited':
      return 'border-ok/30 bg-ok/10 text-ok';
    case 'expired':
      return 'border-err/30 bg-err/10 text-err';
    default:
      return 'border-line-2 bg-panel-2 text-muted';
  }
}

/**
 * 计划审批卡 2.0：
 * - 等待确认（editing）：可编辑表单（标题 / 简介 / 功能行增删 / 交互要点 / 蓝图可视化），
 *   保留 input[aria-label="计划标题"] 与「保存修改并生成」E2E 契约；
 * - 已批准 / 已编辑 / 已过期（read）：收据式只读卡，交互要点与三栏蓝图渐进披露。
 */
export function PlanCard({
  plan,
  editable,
  draft,
  dirty,
  busyLabel,
  disabled = false,
  onDraftChange,
  onApprove,
  onReplan,
}: {
  plan: PlanDTO;
  editable: boolean;
  draft: PlanDraft;
  dirty: boolean;
  busyLabel?: string;
  disabled?: boolean;
  onDraftChange: (patch: Partial<PlanDraft>) => void;
  onApprove: () => void;
  onReplan: () => void;
}) {
  const status: PlanCardStatus = editable
    ? 'editing'
    : plan.status === 'approved' ||
        plan.status === 'edited' ||
        plan.status === 'expired' ||
        plan.status === 'superseded'
      ? plan.status
      : 'draft';
  const label = busyLabel ?? planStatusLabel(status);
  const blueprint = plan.plan.blueprint;
  const interactions = plan.plan.interactions ?? [];
  const featureRows = planFeatureRows(draft.features);

  const blueprintSummary = blueprint
    ? `${blueprint.pages.length} 页 · ${blueprint.dataModel.length} 数据表 · ${blueprint.interactions.length} 交互`
    : '';

  return (
    <div
      data-testid="plan-card"
      data-mode={editable ? 'editing' : 'read'}
      data-status={plan.status}
      onKeyDown={(event) => {
        if (!editable || disabled) return;
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.preventDefault();
          onApprove();
        }
      }}
      className={cn(
        'motion-msg-in rounded-2xl border bg-panel p-3.5 shadow-[var(--shadow-card)]',
        editable ? 'border-accent/35' : 'border-line',
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <AgentBadge agent="emma" state={editable && dirty ? 'thinking' : 'idle'} size={22} sub="产品方案" />
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <span
            className={cn(
              'rounded-full border px-2 py-px text-[10px] font-medium whitespace-nowrap',
              statusTone(status),
            )}
          >
            {label}
          </span>
          <span className="rounded border border-line-2 bg-panel-2 px-1.5 py-px font-mono text-[10px] text-dim">
            v{plan.version}
          </span>
        </span>
      </div>

      {editable ? (
        <>
          <div className="mt-3 space-y-2">
            <label className="block">
              <span className="text-[10px] text-dim">标题</span>
              <input
                aria-label="计划标题"
                value={draft.title}
                disabled={disabled}
                onChange={(event) => onDraftChange({ title: event.target.value })}
                className={cn(FIELD_CLASS, 'text-[14px] font-semibold')}
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-dim">一句话简介</span>
              <textarea
                aria-label="计划简介"
                value={draft.summary}
                rows={2}
                disabled={disabled}
                onChange={(event) => onDraftChange({ summary: event.target.value })}
                className={cn(FIELD_CLASS, 'resize-none text-xs leading-relaxed')}
              />
            </label>

            <div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-dim">功能（一行一条）</span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onDraftChange({ features: addPlanFeatureRow(draft.features) })}
                  className="inline-flex items-center gap-1 rounded-md border border-line-2 px-1.5 py-0.5 text-[10px] text-muted transition hover:border-accent/40 hover:text-ink disabled:opacity-40"
                >
                  <Plus className="size-3" />
                  添加功能
                </button>
              </div>
              <div className="mt-1 space-y-1.5" role="group" aria-label="功能列表">
                {featureRows.map((row, index) => (
                  <div key={index} className="flex items-center gap-1.5">
                    <span className="grid size-5 shrink-0 place-items-center rounded bg-ok/10 text-ok">
                      <Check className="size-2.5" />
                    </span>
                    <input
                      aria-label={`功能 ${index + 1}`}
                      value={row}
                      disabled={disabled}
                      placeholder="描述一个功能点…"
                      onChange={(event) =>
                        onDraftChange({ features: setPlanFeatureRow(draft.features, index, event.target.value) })
                      }
                      className="min-w-0 flex-1 rounded-lg border border-line bg-bg/60 px-2 py-1 text-xs text-ink outline-none transition-colors placeholder:text-dim focus:border-accent/60 disabled:opacity-60"
                    />
                    <button
                      type="button"
                      aria-label={`删除功能 ${index + 1}`}
                      title="删除这一条"
                      disabled={disabled}
                      onClick={() => onDraftChange({ features: removePlanFeatureRow(draft.features, index) })}
                      className="grid size-6 shrink-0 place-items-center rounded-md text-dim transition hover:bg-err/15 hover:text-err disabled:opacity-40"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <details className="group mt-2 rounded-lg border border-line bg-bg/40 px-2.5 py-2">
            <summary className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-muted select-none">
              <span>交互要点（一行一条）</span>
              <span className="text-[10px] text-dim">{interactions.length} 条</span>
            </summary>
            <textarea
              aria-label="交互要点"
              value={draft.interactions}
              rows={2}
              disabled={disabled}
              onChange={(event) => onDraftChange({ interactions: event.target.value })}
              className={cn(FIELD_CLASS, 'resize-none bg-panel/70 text-xs leading-relaxed')}
            />
          </details>

          {blueprint && (
            <details className="group mt-2 rounded-lg border border-line bg-bg/40 px-2.5 py-2">
              <summary className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-muted select-none">
                <span>Bob 架构蓝图</span>
                <span className="text-[10px] text-dim">{blueprintSummary}</span>
              </summary>
              <BlueprintBoard blueprint={blueprint} />
            </details>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={onApprove}
              className="btn-gradient inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition disabled:opacity-40"
            >
              <Check className="size-3.5" />
              {planApproveLabel(dirty)}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={onReplan}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line-2 bg-panel-2 px-3 py-1.5 text-xs text-muted transition hover:text-ink disabled:opacity-40"
            >
              <RotateCw className="size-3.5" />
              重新规划
            </button>
            <span
              className={cn('ml-auto inline-flex items-center gap-1 text-[10px]', dirty ? 'text-warn' : 'text-dim')}
            >
              {dirty && <span className="size-1.5 rounded-full bg-warn" aria-hidden="true" />}
              {dirty ? '未保存修改' : '先改计划再批准 · ⌘/Ctrl+Enter 批准'}
            </span>
          </div>
        </>
      ) : (
        <>
          <div className="mt-2.5 text-[15px] leading-snug font-semibold text-ink">{plan.plan.title}</div>
          {plan.plan.summary && <div className="mt-0.5 text-xs leading-relaxed text-muted">{plan.plan.summary}</div>}
          {(plan.plan.features?.length ?? 0) > 0 && (
            <ul className="mt-2 flex flex-col gap-1">
              {plan.plan.features.map((feature) => (
                <li key={feature} className="flex items-start gap-1.5 text-xs leading-relaxed text-muted">
                  <Check className="mt-0.5 size-3 shrink-0 text-ok" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
          )}
          {interactions.length > 0 && (
            <details className="group mt-2 rounded-lg border border-line bg-bg/40 px-2.5 py-2">
              <summary className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-muted select-none">
                <span>交互要点</span>
                <span className="text-[10px] text-dim">{interactions.length} 条</span>
              </summary>
              <ul className="mt-1.5 flex flex-col gap-1">
                {interactions.map((item) => (
                  <li key={item} className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted">
                    <Sparkles className="mt-0.5 size-2.5 shrink-0 text-accent" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {blueprint && (
            <details className="group mt-2 rounded-lg border border-line bg-bg/40 px-2.5 py-2">
              <summary className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-muted select-none">
                <span>Bob 架构蓝图</span>
                <span className="text-[10px] text-dim">{blueprintSummary}</span>
              </summary>
              <BlueprintBoard blueprint={blueprint} />
            </details>
          )}
          {status === 'expired' && <div className="mt-2 text-[11px] text-err">计划已过期，重新规划一份吧。</div>}
        </>
      )}
    </div>
  );
}

/** 蓝图三栏 mini 视图：页面 / 数据 / 交互 */
function BlueprintBoard({ blueprint }: { blueprint: NonNullable<PlanDTO['plan']['blueprint']> }) {
  const columns = [
    {
      key: 'pages',
      title: '页面',
      tone: 'border-l-accent',
      items: blueprint.pages.map((page) => ({ title: page.name, sub: page.purpose })),
    },
    {
      key: 'data',
      title: '数据',
      tone: 'border-l-accent-2',
      items: blueprint.dataModel.map((model) => ({ title: model.name, sub: model.fields.join(' / ') })),
    },
    {
      key: 'interactions',
      title: '交互',
      tone: 'border-l-ok',
      items: blueprint.interactions.map((item) => ({ title: item.name, sub: item.behavior })),
    },
  ];

  return (
    <div className="mt-2 grid grid-cols-3 gap-1.5" data-testid="blueprint-board">
      {columns.map((column) => (
        <div key={column.key} className="min-w-0 rounded-lg border border-line bg-panel-2/60 p-1.5">
          <div className="mb-1 flex items-center gap-1 text-[10px] font-medium text-muted">
            <span className={cn('h-2.5 w-0.5 rounded-full border-l-2', column.tone)} aria-hidden="true" />
            {column.title}
            <span className="ml-auto font-mono text-[9px] text-dim">{column.items.length}</span>
          </div>
          <div className="space-y-1">
            {column.items.length === 0 ? (
              <div className="text-[10px] text-dim">—</div>
            ) : (
              column.items.slice(0, 3).map((item, index) => (
                <div key={`${item.title}-${index}`} className="rounded border border-line/80 bg-bg/50 px-1.5 py-1">
                  <div className="truncate text-[10px] font-medium text-ink" title={item.title}>
                    {item.title}
                  </div>
                  {item.sub && (
                    <div className="line-clamp-2 text-[9px] leading-3 text-dim" title={item.sub}>
                      {item.sub}
                    </div>
                  )}
                </div>
              ))
            )}
            {column.items.length > 3 && <div className="text-[9px] text-dim">+{column.items.length - 3} 项</div>}
          </div>
        </div>
      ))}
    </div>
  );
}
