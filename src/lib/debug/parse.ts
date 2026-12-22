import type { Plan } from '../types.ts';
import { DEBUG_AGENT_KEYS, isDebugAgentKey, normalizeDebugPlan } from './assemble.ts';
import type { DebugContextInput } from './types.ts';

export const DEBUG_LIMITS = {
  prompt: 4000,
  instruction: 2000,
  errorMessage: 4000,
  errorStack: 8000,
  html: 200_000,
  planJson: 20_000,
  override: 60_000,
} as const;

export type ParsedDebugRequest = { ok: true; input: DebugContextInput } | { ok: false; message: string };

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function tooLong(value: string, max: number, label: string): ParsedDebugRequest | null {
  return value.length > max ? { ok: false, message: `${label}过长（上限 ${max} 字符）` } : null;
}

/** 解析并校验调试台请求体（context / run 共用） */
export function parseDebugInput(raw: unknown): ParsedDebugRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: '请求体必须是 JSON 对象' };
  }
  const obj = raw as Record<string, unknown>;
  if (!isDebugAgentKey(obj.agent)) {
    return { ok: false, message: `agent 必须是 ${DEBUG_AGENT_KEYS.join(' / ')} 之一` };
  }

  const prompt = str(obj.prompt);
  const currentHtml = str(obj.currentHtml);
  const instruction = str(obj.instruction);
  const errorMessage = str(obj.errorMessage);
  const errorStack = str(obj.errorStack);
  const over =
    tooLong(prompt, DEBUG_LIMITS.prompt, '需求') ||
    tooLong(currentHtml, DEBUG_LIMITS.html, 'HTML') ||
    tooLong(instruction, DEBUG_LIMITS.instruction, '修改指令') ||
    tooLong(errorMessage, DEBUG_LIMITS.errorMessage, '错误信息') ||
    tooLong(errorStack, DEBUG_LIMITS.errorStack, '错误堆栈');
  if (over) return over;

  let plan: Plan | null = null;
  const rawPlan = obj.plan;
  if (rawPlan !== undefined && rawPlan !== null && rawPlan !== '') {
    let planValue: unknown = rawPlan;
    if (typeof rawPlan === 'string') {
      if (rawPlan.length > DEBUG_LIMITS.planJson)
        return { ok: false, message: `产品计划过长（上限 ${DEBUG_LIMITS.planJson} 字符）` };
      try {
        planValue = JSON.parse(rawPlan) as unknown;
      } catch {
        return { ok: false, message: '产品计划不是合法 JSON' };
      }
    } else {
      let serialized = '';
      try {
        serialized = JSON.stringify(rawPlan);
      } catch {
        return { ok: false, message: '产品计划无法序列化' };
      }
      if (serialized.length > DEBUG_LIMITS.planJson)
        return { ok: false, message: `产品计划过长（上限 ${DEBUG_LIMITS.planJson} 字符）` };
    }
    const normalized = normalizeDebugPlan(planValue);
    if (!normalized) return { ok: false, message: '产品计划需要至少包含 title 或 summary（字符串）' };
    plan = normalized;
  }

  return {
    ok: true,
    input: { agent: obj.agent, prompt, plan, currentHtml, instruction, errorMessage, errorStack },
  };
}
