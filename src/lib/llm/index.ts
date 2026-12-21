import type { LLMProvider } from './types.ts';
import { createMockProvider } from './mock.ts';
import { createOpenAIProvider } from './openai.ts';

export const DEFAULT_MODEL = 'Qwen/Qwen3-Coder-480B-A35B-Instruct';
export const DEFAULT_BASE_URL = 'https://api.siliconflow.cn/v1';

export type LlmMode = 'mock' | 'live';

function env(name: string): string {
  return (process.env[name] ?? '').trim();
}

export function getLlmMode(): { mode: LlmMode; model: string } {
  const forced = env('LLM_PROVIDER').toLowerCase();
  const hasKey = env('LLM_API_KEY').length > 0;
  const live = forced === 'openai' ? true : forced === 'mock' ? false : hasKey;
  if (!live) return { mode: 'mock', model: 'mock-1' };
  return { mode: 'live', model: env('LLM_MODEL') || DEFAULT_MODEL };
}

export interface ResolvedProvider {
  provider: LLMProvider;
  model: string;
  plannerModel: string;
  mode: LlmMode;
}

export function getProvider(): ResolvedProvider {
  const { mode } = getLlmMode();
  if (mode === 'mock') {
    return { provider: createMockProvider(), model: 'mock-1', plannerModel: 'mock-1', mode };
  }
  const model = env('LLM_MODEL') || DEFAULT_MODEL;
  const plannerModel = env('LLM_PLANNER_MODEL') || model;
  const provider = createOpenAIProvider({
    baseUrl: env('LLM_BASE_URL') || DEFAULT_BASE_URL,
    apiKey: env('LLM_API_KEY'),
    defaultModel: model,
  });
  return { provider, model, plannerModel, mode };
}
