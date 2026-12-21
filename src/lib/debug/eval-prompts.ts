import prompts from '../../../docs/eval/prompts.json';

export interface EvalPromptItem {
  id: string;
  prompt: string;
}

/** 评测集（docs/eval/prompts.json）——与 scripts/eval.mjs 同源，供调试工具台一键载入需求 */
export const EVAL_PROMPTS: EvalPromptItem[] = (prompts as EvalPromptItem[]).filter(
  (p) => p && typeof p.id === 'string' && typeof p.prompt === 'string',
);
