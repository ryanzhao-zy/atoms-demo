import type { AgentId, ModelRole } from '../types.ts';
import type { LLMProvider } from './types.ts';
import { createMockProvider } from './mock.ts';
import { createOpenAIProvider } from './openai.ts';

export const DEFAULT_MODEL = 'Qwen/Qwen3-Coder-480B-A35B-Instruct';
export const DEFAULT_BASE_URL = 'https://api.siliconflow.cn/v1';

export type LlmMode = 'mock' | 'live';

export interface ModelSpec {
  id: string;
  baseUrl: string;
  model: string;
  priceInPerM: number;
  priceOutPerM: number;
  maxOutputTokens: number;
  roles: ModelRole[];
}

function env(name: string): string {
  return (process.env[name] ?? '').trim();
}

function envNum(name: string, fallback: number): number {
  const n = Number(env(name));
  return Number.isFinite(n) ? n : fallback;
}

export function modelRoleForAgent(agent: AgentId): ModelRole {
  switch (agent) {
    case 'mike':
    case 'emma':
    case 'bob':
      return 'fast';
    case 'alex':
    case 'editor':
    case 'healer':
      return 'coder';
    case 'judge':
      return 'judge';
    case 'iris':
      return 'research';
    default:
      return 'fast';
  }
}

export function getLlmMode(): { mode: LlmMode; model: string } {
  const forced = env('LLM_PROVIDER').toLowerCase();
  const hasKey = env('LLM_API_KEY').length > 0;
  const live = forced === 'openai' ? true : forced === 'mock' ? false : hasKey;
  if (!live) return { mode: 'mock', model: 'mock-1' };
  return { mode: 'live', model: env('LLM_MODEL') || DEFAULT_MODEL };
}

/** 模型注册表：fast / coder 两个角色可由 env 指向不同模型（都走 OpenAI 兼容端点） */
export function getModelRegistry(): Record<ModelRole, ModelSpec> {
  const { mode } = getLlmMode();
  const baseUrl = (env('LLM_BASE_URL') || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const maxOutputTokens = Number(env('LLM_MAX_OUTPUT_TOKENS')) || 8192;
  const priceInPerM = envNum('LLM_PRICE_IN_PER_M', 0);
  const priceOutPerM = envNum('LLM_PRICE_OUT_PER_M', 0);
  if (mode === 'mock') {
    const mock: ModelSpec = { id: 'mock', baseUrl: 'mock://', model: 'mock-1', priceInPerM: 0, priceOutPerM: 0, maxOutputTokens, roles: ['fast', 'coder', 'judge', 'research'] };
    return { fast: mock, coder: mock, judge: mock, research: mock };
  }
  const coder = env('LLM_MODEL') || DEFAULT_MODEL;
  const fast = env('LLM_MODEL_FAST') || env('LLM_PLANNER_MODEL') || coder;
  const spec = (id: string, model: string, roles: ModelRole[]): ModelSpec => ({
    id,
    baseUrl,
    model,
    priceInPerM,
    priceOutPerM,
    maxOutputTokens,
    roles,
  });
  return {
    fast: spec('fast', fast, ['fast']),
    coder: spec('coder', coder, ['coder']),
    judge: spec('judge', env('LLM_MODEL_JUDGE') || coder, ['judge']),
    research: spec('research', env('LLM_MODEL_RESEARCH') || fast, ['research']),
  };
}

export function resolveModel(role: ModelRole): ModelSpec {
  return getModelRegistry()[role];
}

export function estimateCost(promptTokens: number, completionTokens: number, spec: { priceInPerM: number; priceOutPerM: number }): number {
  const cost = (promptTokens * spec.priceInPerM + completionTokens * spec.priceOutPerM) / 1_000_000;
  return Math.round(cost * 10000) / 10000;
}

export interface ResolvedProvider {
  provider: LLMProvider;
  mode: LlmMode;
}

/** 进程级 provider 单例（Mock 或 OpenAI 兼容） */
const g = globalThis as unknown as { __nucleusProvider?: { key: string; provider: LLMProvider } };

export function getProvider(): ResolvedProvider {
  const { mode } = getLlmMode();
  const key = mode === 'mock' ? 'mock' : `openai:${env('LLM_BASE_URL')}:${env('LLM_MODEL')}:${env('LLM_API_KEY').length}`;
  if (g.__nucleusProvider && g.__nucleusProvider.key === key) {
    return { provider: g.__nucleusProvider.provider, mode };
  }
  const provider =
    mode === 'mock'
      ? createMockProvider()
      : createOpenAIProvider({
          baseUrl: env('LLM_BASE_URL') || DEFAULT_BASE_URL,
          apiKey: env('LLM_API_KEY'),
          defaultModel: env('LLM_MODEL') || DEFAULT_MODEL,
        });
  g.__nucleusProvider = { key, provider };
  return { provider, mode };
}
