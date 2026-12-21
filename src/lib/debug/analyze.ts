import { parseBlueprint, parsePlan, parseTriage } from '../contracts/validate.ts';
import { extractHtml } from '../html.ts';
import { validateHtmlStatic } from '../verify.ts';
import type { DebugAgentKey, DebugAnalysis } from './types.ts';

/**
 * 调试工具台 · 试跑结果的确定性解析与校验（纯函数）
 *
 * 与编排里使用的解析 / 校验函数同源：Mike → parseTriage，Emma → parsePlan，Bob → parseBlueprint，
 * Alex / Editor / Healer → extractHtml + validateHtmlStatic（9 项契约校验）。
 */
export function analyzeDebugOutput(agent: DebugAgentKey, text: string, prompt: string): DebugAnalysis | null {
  if (!text.trim()) return null;
  switch (agent) {
    case 'mike':
      return { kind: 'triage', parsed: parseTriage(text) };
    case 'emma':
      return { kind: 'plan', parsed: parsePlan(text, prompt) };
    case 'bob':
      return { kind: 'blueprint', parsed: parseBlueprint(text) };
    default: {
      const validation = validateHtmlStatic(text);
      const extracted = extractHtml(text);
      const bytes = validation.html ? new TextEncoder().encode(validation.html).length : 0;
      return {
        kind: 'html',
        extracted: Boolean(extracted),
        ok: validation.report.ok,
        issues: validation.report.issues,
        htmlChars: validation.html?.length ?? 0,
        bytes,
      };
    }
  }
}
