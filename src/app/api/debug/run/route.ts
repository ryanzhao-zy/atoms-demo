import { NextRequest } from 'next/server';
import { jsonError, toErrorCode, toErrorMessage } from '@/lib/errors';
import { llmTimeoutMs } from '@/lib/contracts';
import { estimateCost, getProvider, resolveModel } from '@/lib/llm/models';
import { requireAdminToken } from '@/lib/debug/http';
import { DEFAULT_DEBUG_PROMPT, assembleDebugContext } from '@/lib/debug/assemble';
import { analyzeDebugOutput } from '@/lib/debug/analyze';
import { DEBUG_LIMITS, parseDebugInput } from '@/lib/debug/parse';
import type { DebugRunResponse } from '@/lib/debug/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * 调试工具台：按角色真实试跑一次（复用真实 provider / 模型注册表 / 解析与校验），
 * 支持仅本次生效的 system / user 覆盖，便于产研迭代上下文。
 * 不写 runs、不计配额。
 */
export async function POST(request: NextRequest) {
  const denied = requireAdminToken(request);
  if (denied) return denied;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonError('INVALID_ARGUMENT', '请求体不是合法 JSON');
  }
  const parsed = parseDebugInput(raw);
  if (!parsed.ok) return jsonError('INVALID_ARGUMENT', parsed.message);
  const body = raw as Record<string, unknown>;

  const ctx = assembleDebugContext(parsed.input);
  const effectivePrompt = (parsed.input.prompt ?? '').trim() || DEFAULT_DEBUG_PROMPT;

  const systemOverride = typeof body.systemOverride === 'string' ? body.systemOverride : '';
  const userOverride = typeof body.userOverride === 'string' ? body.userOverride : '';
  if (systemOverride.length > DEBUG_LIMITS.override || userOverride.length > DEBUG_LIMITS.override) {
    return jsonError('INVALID_ARGUMENT', `覆盖文本过长（上限 ${DEBUG_LIMITS.override} 字符）`);
  }
  const overridden = { system: systemOverride.trim().length > 0, user: userOverride.trim().length > 0 };
  const system = overridden.system ? systemOverride : ctx.system;
  const user = overridden.user ? userOverride : ctx.user;

  const requested =
    typeof body.maxOutputTokens === 'number' && Number.isFinite(body.maxOutputTokens)
      ? Math.floor(body.maxOutputTokens)
      : ctx.maxOutputTokens;
  const maxOutputTokens = Math.min(8192, Math.max(64, requested));

  const spec = resolveModel(ctx.modelRole);
  const { provider } = getProvider();
  const startedAt = Date.now();
  let ttftMs = 0;
  let text = '';
  let promptTokens = 0;
  let completionTokens = 0;
  let error: DebugRunResponse['error'] = null;

  try {
    for await (const chunk of provider.streamChat({
      purpose: ctx.purpose,
      model: spec.model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      maxOutputTokens,
      signal: AbortSignal.timeout(llmTimeoutMs()),
    })) {
      if (chunk.type === 'text') {
        if (!ttftMs) ttftMs = Date.now() - startedAt;
        text += chunk.text;
      } else {
        promptTokens = chunk.promptTokens;
        completionTokens = chunk.completionTokens;
      }
    }
  } catch (err) {
    // 截断（LLM_TRUNCATED）等错误保留已产出的部分文本，方便判断是上限还是上下文问题
    error = { code: toErrorCode(err), message: toErrorMessage(err) };
  }

  const durationMs = Date.now() - startedAt;
  if (completionTokens === 0) completionTokens = Math.ceil(text.length / 2.5);
  if (promptTokens === 0) promptTokens = Math.ceil((system.length + user.length) / 3);
  const costEst = !text && error ? 0 : estimateCost(promptTokens, completionTokens, spec);
  const result = text.trim() ? analyzeDebugOutput(ctx.agent, text, effectivePrompt) : null;

  const payload: DebugRunResponse = {
    ok: !error,
    error,
    agent: ctx.agent,
    purpose: ctx.purpose,
    model: spec.model,
    modelRole: ctx.modelRole,
    promptVersion: ctx.promptVersion,
    overridden,
    maxOutputTokens,
    text,
    usage: { promptTokens, completionTokens, costEst },
    durationMs,
    ttftMs,
    result,
  };
  return Response.json(payload);
}
