import type { Plan } from '../types.ts';
import type { ChatChunk, ChatRequest, LLMProvider } from './types.ts';
import { deriveFallbackTitle } from './prompts.ts';
import { applyMockEdit, applyMockHeal, buildMockApp } from './mock-template.ts';

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export function buildMockPlan(prompt: string): Plan {
  const title = deriveFallbackTitle(prompt);
  return {
    title,
    summary: `「${title}」：开箱即用的小工具，数据保存在浏览器本地。`,
    features: ['快速新增与删除条目', '按状态筛选（全部 / 进行中 / 已完成）', '完成进度统计', 'localStorage 本地持久化'],
  };
}

function extractHtmlFromUserMessage(userMsg: string): string {
  const m = /```html\r?\n([\s\S]*?)\r?\n```/.exec(userMsg);
  return m ? m[1] : '';
}

export interface MockProviderOptions {
  /** 每块流式输出的间隔毫秒；默认读 MOCK_DELAY_MS，未配置为 14 */
  chunkDelayMs?: number;
  chunkSize?: number;
}

/**
 * Mock Provider：输出与真实模型同构的原始文本（JSON / ```html 围栏），
 * 让 pipeline 的解析、抽取、校验、持久化逻辑在无 Key 时也能被完整地端到端验证。
 */
export function createMockProvider(options: MockProviderOptions = {}): LLMProvider {
  const envDelay = Number(process.env.MOCK_DELAY_MS);
  const chunkDelayMs = options.chunkDelayMs ?? (Number.isFinite(envDelay) ? envDelay : 14);
  const chunkSize = options.chunkSize ?? 160;

  async function* streamChat(req: ChatRequest): AsyncGenerator<ChatChunk> {
    const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    let output = '';

    if (req.purpose === 'plan') {
      const prompt = lastUser.replace(/^用户需求：/, '');
      output = JSON.stringify(buildMockPlan(prompt), null, 2);
    } else if (req.purpose === 'build') {
      const promptMatch = /用户需求：([\s\S]*?)\n\n产品方案：/.exec(lastUser);
      const titleMatch = /标题：([^\n]+)/.exec(lastUser);
      const prompt = promptMatch ? promptMatch[1] : lastUser;
      const title = titleMatch ? titleMatch[1].trim() : deriveFallbackTitle(prompt);
      output = '```html\n' + buildMockApp({ title, prompt }) + '\n```';
    } else if (req.purpose === 'edit') {
      const html = extractHtmlFromUserMessage(lastUser);
      const instructionMatch = /用户的修改要求：([\s\S]*)$/.exec(lastUser);
      const instruction = instructionMatch ? instructionMatch[1].trim() : '优化界面';
      output = '```html\n' + applyMockEdit(html, instruction) + '\n```';
    } else {
      const html = extractHtmlFromUserMessage(lastUser);
      const healed = applyMockHeal(html);
      if (!healed.fixed) {
        // 没有找到注入的模拟错误：原样返回，并附带一行注释说明
        output = '```html\n' + html.replace(/<\/body>/i, '<!-- mock-heal: no-op -->\n</body>') + '\n```';
      } else {
        output = '```html\n' + healed.html + '\n```';
      }
    }

    const promptChars = req.messages.reduce((n, m) => n + m.content.length, 0);
    const step = req.purpose === 'plan' ? 48 : chunkSize;

    // 模拟首 token 延迟
    await delay(req.purpose === 'plan' ? chunkDelayMs * 6 : chunkDelayMs * 10, req.signal);

    for (let i = 0; i < output.length; i += step) {
      if (req.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      yield { type: 'text', text: output.slice(i, i + step) };
      await delay(chunkDelayMs, req.signal);
    }
    yield {
      type: 'usage',
      promptTokens: Math.ceil(promptChars / 3),
      completionTokens: Math.ceil(output.length / 2.5),
    };
  }

  return { name: 'mock', streamChat };
}
