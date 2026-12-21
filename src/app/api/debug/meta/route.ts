import { NextRequest } from 'next/server';
import { PROMPT_VERSION } from '@/lib/contracts';
import { getLlmMode, resolveModel } from '@/lib/llm/models';
import { requireAdminToken } from '@/lib/debug/http';
import {
  DEFAULT_DEBUG_PROMPT,
  SAMPLE_ERROR,
  SAMPLE_HTML,
  SAMPLE_INSTRUCTION,
  SAMPLE_PLAN_JSON,
  getDebugAgents,
} from '@/lib/debug/assemble';
import { EVAL_PROMPTS } from '@/lib/debug/eval-prompts';
import type { DebugMetaResponse } from '@/lib/debug/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 调试工具台元数据：角色目录（含当前模型）、评测集、示例输入、LLM 模式 */
export async function GET(request: NextRequest) {
  const denied = requireAdminToken(request);
  if (denied) return denied;

  const body: DebugMetaResponse = {
    promptVersion: PROMPT_VERSION,
    llm: getLlmMode(),
    agents: getDebugAgents().map((a) => ({ ...a, model: resolveModel(a.modelRole).model })),
    evalPrompts: EVAL_PROMPTS,
    samples: {
      prompt: DEFAULT_DEBUG_PROMPT,
      plan: SAMPLE_PLAN_JSON,
      html: SAMPLE_HTML,
      instruction: SAMPLE_INSTRUCTION,
      error: SAMPLE_ERROR,
    },
  };
  return Response.json(body);
}
