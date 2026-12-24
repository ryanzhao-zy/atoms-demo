import type { Blueprint, Plan } from '../types.ts';
import type { ChatChunk, ChatRequest, LLMProvider } from './types.ts';
import { deriveFallbackTitle } from './prompts.ts';
import { formatProjectText, parseProjectText } from '../artifact.ts';
import {
  applyMockEdit,
  applyMockHeal,
  applyMockProjectEdit,
  applyMockProjectHeal,
  buildMockApp,
  buildMockProjectFiles,
} from './mock-template.ts';
import { extractMockQuestion, heuristicHomeIntent, heuristicIntent } from '../agents/chat.ts';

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

/** Mock 只读问答回复：从上下文里提取标题 / 版本 / 功能，让闭环测试能验证真实上下文装配 */
export function buildMockChatReply(contextPrompt: string): string {
  const question = extractMockQuestion(contextPrompt);
  const title = /项目：([^\n]+)/.exec(contextPrompt)?.[1]?.trim() || '这个应用';
  const version = /当前版本：v(\d+)/.exec(contextPrompt)?.[1];
  const featuresBlock = /功能：\n((?:- [^\n]+\n?)+)/.exec(contextPrompt)?.[1] ?? '';
  const features = featuresBlock
    .split('\n')
    .map((l) => l.replace(/^- /, '').trim())
    .filter(Boolean)
    .slice(0, 4);

  if (/^(你好|您好|hi|hello|嗨|哈喽|在吗|嘿|谢谢|好的|收到)[!！。.,，~～\s]*$/i.test(question)) {
    return `你好，我是 Mike。关于「${title}」${version ? `（当前 v${version}）` : ''}，可以问我功能、实现或使用方式；想改界面或功能，直接把修改要求告诉我就行。`;
  }
  if (/(功能|做什么|哪些|介绍|有什么|能干嘛)/.test(question)) {
    const list =
      features.length > 0 ? features.map((f) => `· ${f}`).join('\n') : '· 单页应用，可交互并保存在浏览器本地';
    return `「${title}」目前${version ? `是 v${version}` : ''}，主要功能：\n${list}\n\n想调整哪一项，直接告诉我修改要求就行。`;
  }
  if (/(为什么|原理|实现|怎么|localStorage|数据)/.test(question)) {
    return `「${title}」是一个单文件 HTML 应用：样式、脚本和数据都内联在页面里，数据保存在浏览器 localStorage，刷新后仍会保留。\n\n需要改交互或样式的话，直接说要求即可。`;
  }
  if (/(版本|历史|回滚|改了几次)/.test(question)) {
    return `当前版本是 v${version ?? '1'}，可以在左侧版本时间线里切换预览、对比差异或回滚到历史版本。\n\n想改哪里，直接告诉我。`;
  }
  return `我在。关于「${title}」${version ? `（当前 v${version}）` : ''}，你可以问我功能、实现或使用方式；想改界面或功能，直接把修改要求告诉我，我交给 Alex 处理。`;
}

/** Mock 首页对话回复：问候 / 咨询 / 引导描述应用 */
export function buildMockHomeChatReply(question: string): string {
  const q = question.trim();
  if (/^(你好|您好|hi|hello|嗨|哈喽|在吗|嘿)/i.test(q)) {
    return '你好，我是 Mike。告诉我你想做什么应用，我会分诊组队、让 Emma / Bob 出方案，确认后由 Alex 构建并自检。想做什么应用？';
  }
  if (/(能做什么|可以做什么|能帮我做什么|能干什么|你是谁|怎么用|如何使用|帮助|help)/i.test(q)) {
    return '我是 Mike，可以把一句话想法变成可用的网页应用：分诊组队、可编辑计划、构建与自检、迭代回滚和发布。想做什么应用？直接描述给我就行。';
  }
  return '收到。直接把想做的应用告诉我（例如“做一个支持分类和搜索的待办清单”），我就召集小队开始规划。';
}

export interface MockProviderOptions {
  chunkDelayMs?: number;
  chunkSize?: number;
  /**
   * build/edit/heal 输出形态：false（默认）输出单文件 ```html 围栏；
   * true 输出多文件 ```project 围栏（标准 React 工程）。
   * 也可通过环境变量 MOCK_PROJECT_FILES=1 开启，二者取 or。
   */
  projectFiles?: boolean;
}

/**
 * Mock Provider：输出与真实模型同构的原始文本（JSON / ```html 围栏 / ```project 围栏），
 * 让解析、校验、持久化与 SSE 事件在无 Key 时也能被完整地端到端验证。
 */
export function createMockProvider(options: MockProviderOptions = {}): LLMProvider {
  const envDelay = Number(process.env.MOCK_DELAY_MS);
  const chunkDelayMs = options.chunkDelayMs ?? (Number.isFinite(envDelay) ? envDelay : 14);
  const chunkSize = options.chunkSize ?? 160;
  const projectFiles = options.projectFiles ?? /^(1|true|yes)$/i.test(process.env.MOCK_PROJECT_FILES ?? '');

  /** mock 输出：单 HTML 或 ```html 围栏 */
  const wrapHtml = (html: string) => '```html\n' + html + '\n```';
  /** mock 输出：多文件 ```project 围栏 */
  const wrapProject = (files: Record<string, string>) => formatProjectText(files);
  /** 从用户消息提取多文件输入（```project 围栏），无则回退 null */
  const extractProjectInput = (userMsg: string): Record<string, string> | null => parseProjectText(userMsg);

  async function* streamChat(req: ChatRequest): AsyncGenerator<ChatChunk> {
    const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    let output = '';

    if (req.purpose === 'home_intent') {
      output = JSON.stringify({ intent: heuristicHomeIntent(lastUser) });
    } else if (req.purpose === 'home_chat') {
      output = buildMockHomeChatReply(lastUser);
    } else if (req.purpose === 'intent') {
      output = JSON.stringify({ intent: heuristicIntent(lastUser) });
    } else if (req.purpose === 'chat') {
      output = buildMockChatReply(lastUser);
    } else if (req.purpose === 'refine') {
      // 与真实 Mike 提炼同构：输出 1 行「- 」开头的具体改动指令（从反馈原文派生）
      const feedback =
        /用户的迭代反馈原文：([\s\S]*?)\n\n/.exec(lastUser)?.[1]?.trim() ||
        extractMockQuestion(lastUser).split('\n\n')[0]?.trim() ||
        lastUser;
      output = `- 定位并修复反馈所述现象：${feedback.slice(0, 48)}；保持其他功能不变，自检 390px 窄屏布局对齐`;
    } else if (req.purpose === 'triage') {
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
      output = projectFiles
        ? wrapProject(buildMockProjectFiles({ title, prompt }))
        : wrapHtml(buildMockApp({ title, prompt }));
    } else if (req.purpose === 'edit') {
      const instructionMatch = /用户的修改要求：([\s\S]*)$/.exec(lastUser);
      const instruction = instructionMatch ? instructionMatch[1].trim() : '优化界面';
      const projectInput = extractProjectInput(lastUser);
      if (projectInput) {
        // 当前版本为多文件工程：按多文件形态迭代
        output = wrapProject(applyMockProjectEdit(projectInput, instruction));
      } else {
        const html = extractHtmlFromUserMessage(lastUser);
        output = wrapHtml(applyMockEdit(html, instruction));
      }
    } else {
      // heal（运行错误 / 校验问题修复）
      const projectInput = extractProjectInput(lastUser);
      if (projectInput) {
        // 当前版本为多文件工程：按多文件形态自愈
        const healed = applyMockProjectHeal(projectInput);
        if (!healed.fixed) {
          const notice = '\n<!-- mock-heal: no-op -->';
          const html = healed.files['index.html'] ?? '';
          healed.files['index.html'] = html.includes('</body>')
            ? html.replace(/<\/body>/i, `${notice}\n</body>`)
            : html + notice;
        }
        output = wrapProject(healed.files);
      } else {
        const html = extractHtmlFromUserMessage(lastUser);
        const healed = applyMockHeal(html);
        if (!healed.fixed) {
          const notice = '\n<!-- mock-heal: no-op -->';
          output = wrapHtml(html.includes('</body>') ? html.replace(/<\/body>/i, `${notice}\n</body>`) : html + notice);
        } else {
          output = wrapHtml(healed.html);
        }
      }
    }

    const promptChars = req.messages.reduce((n, m) => n + m.content.length, 0);
    const step =
      req.purpose === 'intent' ||
      req.purpose === 'home_intent' ||
      req.purpose === 'triage' ||
      req.purpose === 'plan' ||
      req.purpose === 'blueprint'
        ? 48
        : chunkSize;
    const firstDelay =
      req.purpose === 'build'
        ? chunkDelayMs * 10
        : req.purpose === 'intent' || req.purpose === 'home_intent'
          ? chunkDelayMs
          : chunkDelayMs * 3;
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
