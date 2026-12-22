import type { Blueprint, Plan } from '../types.ts';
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
    interactions: ['回车快速添加', '点击切换完成状态', '清除已完成'],
  };
}

export function buildMockTriage(prompt: string) {
  const complex = prompt.length > 60;
  const standard = prompt.length > 24;
  const complexity = complex ? 'complex' : standard ? 'standard' : 'simple';
  const roles = [
    { id: 'emma', reason: '把需求收敛为可执行规格' },
    ...(complex ? [{ id: 'bob', reason: '复杂需求需要架构蓝图' }] : []),
    { id: 'alex', reason: '实现并交付应用' },
  ];
  const skipped = [...(complex ? [] : [{ id: 'bob', reason: '需求简单，无需架构蓝图' }])];
  return { complexity, roles, skipped, summary: complex ? 'Emma 规划、Bob 出蓝图、Alex 构建' : 'Emma 规划、Alex 构建' };
}

export function buildMockBlueprint(): Blueprint {
  return {
    pages: [{ name: '主页', purpose: '列表 + 筛选 + 统计的主工作区' }],
    dataModel: [{ name: 'items', fields: ['id', 'text', 'category', 'done', 'createdAt'] }],
    interactions: [
      { name: '添加', behavior: '输入文本回车或点击添加按钮' },
      { name: '筛选', behavior: '按状态与分类切换列表' },
      { name: '清除', behavior: '删除已完成项' },
    ],
    techNotes: ['localStorage 保存 items', 'CSS 变量定义主题色'],
  };
}

function extractHtmlFromUserMessage(userMsg: string): string {
  const m = /```html\r?\n([\s\S]*?)\r?\n```/.exec(userMsg);
  return m ? m[1] : '';
}

export interface MockProviderOptions {
  chunkDelayMs?: number;
  chunkSize?: number;
}

/**
 * Mock Provider：输出与真实模型同构的原始文本（JSON / ```html 围栏），
 * 让解析、校验、持久化与 SSE 事件在无 Key 时也能被完整地端到端验证。
 */
export function createMockProvider(options: MockProviderOptions = {}): LLMProvider {
  const envDelay = Number(process.env.MOCK_DELAY_MS);
  const chunkDelayMs = options.chunkDelayMs ?? (Number.isFinite(envDelay) ? envDelay : 14);
  const chunkSize = options.chunkSize ?? 160;

  async function* streamChat(req: ChatRequest): AsyncGenerator<ChatChunk> {
    const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    let output = '';

    if (req.purpose === 'triage') {
      output = JSON.stringify(buildMockTriage(lastUser.replace(/^用户需求：/, '')), null, 2);
    } else if (req.purpose === 'plan') {
      const prompt = (lastUser.match(/用户需求：([\s\S]*?)(\n\n|$)/)?.[1] ?? lastUser).trim();
      output = JSON.stringify(buildMockPlan(prompt), null, 2);
    } else if (req.purpose === 'blueprint') {
      output = JSON.stringify(buildMockBlueprint(), null, 2);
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
      // heal（运行错误 / 校验问题修复）
      const html = extractHtmlFromUserMessage(lastUser);
      const healed = applyMockHeal(html);
      if (!healed.fixed) {
        const notice = '\n<!-- mock-heal: no-op -->';
        output =
          '```html\n' +
          (html.includes('</body>') ? html.replace(/<\/body>/i, `${notice}\n</body>`) : html + notice) +
          '\n```';
      } else {
        output = '```html\n' + healed.html + '\n```';
      }
    }

    const promptChars = req.messages.reduce((n, m) => n + m.content.length, 0);
    const step = req.purpose === 'triage' || req.purpose === 'plan' || req.purpose === 'blueprint' ? 48 : chunkSize;
    const firstDelay = req.purpose === 'build' ? chunkDelayMs * 10 : chunkDelayMs * 3;
    await delay(firstDelay, req.signal);

    for (let i = 0; i < output.length; i += step) {
      if (req.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      yield { type: 'text', text: output.slice(i, i + step) };
      await delay(chunkDelayMs, req.signal);
    }
    yield { type: 'usage', promptTokens: Math.ceil(promptChars / 3), completionTokens: Math.ceil(output.length / 2.5) };
  }

  return { name: 'mock', streamChat };
}
