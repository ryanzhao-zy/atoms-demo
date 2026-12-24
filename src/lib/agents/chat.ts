import type { MessageDTO, PlanDTO, ProjectDTO, VersionDTO } from '../types.ts';

/**
 * 工作台自然对话的纯函数辅助：
 * - heuristicIntent / parseIntentDecision：统一消息入口的意图路由（只读问答 chat / 迭代修改 edit）；
 * - buildChatContext：为只读问答装配项目上下文（计划、当前版本、HTML 片段、最近对话）。
 * 不碰网络 / DOM，Node 单测可直接覆盖。
 */
export type ChatIntent = 'chat' | 'edit';

const QUESTION_START =
  /^(为什么|为何|怎么|如何|什么|哪些|哪一|是否|能否|能不能|可以|可不可以|请解释|解释|介绍|说明|总结|帮我看看|帮我分析|你觉得|评价|聊聊|你能|你可以|你是谁|请问|问一下)/;
const SMALL_TALK = /^(你好|您好|hi|hello|嗨|哈喽|在吗|嘿|谢谢|好的|收到|明白|再见|拜拜)[!！。.,，~～\s]*$/i;
const ACTION_CUE =
  /(修改|改成|改为|改一下|换掉|换成|换一个|变成|做成|加上|加个|加一个|添加|新增|删除|删掉|去掉|移除|修复|修一下|注入|调整|优化|重写|更新|替换|把.{0,16}(改|换|加|删|移|修|调|变))/;
/** 现象 / 吐槽式反馈：没说动作词，但隐含「把它修好」的诉求（不含「怎么对齐」这类实现问询） */
const COMPLAINT_CUE =
  /(没对齐|对不齐|未对齐|错位|错乱|乱了|溢出|超出屏幕|重叠|遮挡|看不清|看不见|点不动|点不了|没反应|无响应|显示不全|排版乱|太挤|太小|太大|歪)/;
const INTERROGATIVE = /(为什么|为何|怎么|如何|什么意思|是什么|是不是|能不能|可不可以|你知道吗|作用是)/;

/** 规则兜底：无法从模型输出解析意图时使用（也用于 Mock 路由与单测） */
export function heuristicIntent(content: string): ChatIntent {
  const text = content.trim();
  if (!text) return 'chat';
  if (SMALL_TALK.test(text)) return 'chat';
  if (QUESTION_START.test(text)) return 'chat';
  if (ACTION_CUE.test(text)) return 'edit';
  // 现象反馈（「卡片没对齐」）算隐式改动诉求；但「为什么没对齐」这类带疑问词的先当作问答
  if (COMPLAINT_CUE.test(text) && !INTERROGATIVE.test(text)) return 'edit';
  if (/[?？]\s*$/.test(text) || INTERROGATIVE.test(text) || /(吗|呢|哪些|解释|介绍|说明)/.test(text)) return 'chat';
  // 没有问句特征时按修改指令处理，保持原有迭代链路的行为
  return 'edit';
}

export type HomeIntent = 'create' | 'chat';

const HOME_GREETING = /^(你好|您好|hi|hello|嗨|哈喽|在吗|嘿|早上好|晚上好|下午好)[!！。.,，\s]*$/i;
const HOME_CHAT_CUE =
  /(你能做什么|你可以做什么|能帮我做什么|能干什么|你是谁|怎么用|如何使用|怎么开始|帮助|help|介绍一下你自己|介绍一下这个产品|你能干嘛)/i;
const HOME_CREATE_CUE =
  /(做|生成|创建|开发|写|搭|设计|实现|来一个|来个|想要|我要).{0,16}(一个|个|款|网站|网页|页面|应用|app|工具|游戏|看板|清单|记账|待办|计算器|番茄钟|投票|作品集|问卷|博客|商城|官网|首页|后台|系统|平台|小程序|h5)/i;
const HOME_APP_NOUN =
  /(待办|记账|清单|看板|计算器|番茄钟|投票器?|作品集|问卷|小游戏|游戏|官网|首页|商城|博客|后台|应用|网站|网页|页面|工具|小程序|app)/i;
const HOME_QUESTION_CUE = /([?？]\s*$|吗|呢|为什么|怎么|如何|什么|哪些|介绍|解释|说明|建议|区别|原理)/;

/** 首页意图兜底：只有明确描述「要做的东西」才进入建项目流程，问候 / 提问 / 闲聊交给 Mike 回答 */
export function heuristicHomeIntent(content: string): HomeIntent {
  const text = content.trim();
  if (!text) return 'chat';
  if (HOME_GREETING.test(text)) return 'chat';
  if (HOME_CHAT_CUE.test(text)) return 'chat';
  if (HOME_CREATE_CUE.test(text)) return 'create';
  if (HOME_APP_NOUN.test(text) && !HOME_QUESTION_CUE.test(text)) return 'create';
  return 'chat';
}

export function parseHomeIntentDecision(
  raw: string,
  originalContent: string,
): { intent: HomeIntent; source: 'llm' | 'fallback' } {
  const text = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const candidates: string[] = [text];
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as { intent?: unknown };
      if (parsed?.intent === 'create' || parsed?.intent === 'chat') return { intent: parsed.intent, source: 'llm' };
    } catch {
      /* try next */
    }
  }
  const match = /"intent"\s*:\s*"(create|chat)"/i.exec(text);
  if (match) return { intent: match[1].toLowerCase() as HomeIntent, source: 'llm' };
  return { intent: heuristicHomeIntent(originalContent), source: 'fallback' };
}

export interface IntentDecision {
  intent: ChatIntent;
  source: 'llm' | 'fallback';
}

/** 解析路由模型的 JSON 输出；解析失败 / 非法值回退到启发式规则 */
export function parseIntentDecision(raw: string, originalContent: string): IntentDecision {
  const text = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const candidates: string[] = [text];
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as { intent?: unknown };
      if (parsed?.intent === 'chat' || parsed?.intent === 'edit') {
        return { intent: parsed.intent, source: 'llm' };
      }
    } catch {
      /* try next */
    }
  }
  const match = /"intent"\s*:\s*"(chat|edit)"/i.exec(text);
  if (match) return { intent: match[1].toLowerCase() as ChatIntent, source: 'llm' };
  return { intent: heuristicIntent(originalContent), source: 'fallback' };
}

/**
 * 迭代诉求提炼输出的归一（纯函数）：Mike 把用户含糊反馈转成 1–3 条可执行改动指令。
 * 去掉围栏 / 项目符号差异，最多 4 行、总长截断；无有效内容返回 ''（调用方回退原话）。
 */
export function parseRefinedRequirement(raw: string, limit = 240): string {
  const lines = (raw ?? '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^```/.test(line) && !/^(system|user|assistant):/i.test(line))
    .map((line) => `- ${line.replace(/^[-*·•]\s*/, '').replace(/^\[\d+\]\s*/, '')}`)
    .slice(0, 4);
  const out = lines.join('\n');
  if (!out) return '';
  return out.length > limit ? `${out.slice(0, limit)}…` : out;
}

export interface ChatContextInput {
  project: ProjectDTO;
  plan?: PlanDTO | null;
  version?: VersionDTO | null;
  messages: readonly MessageDTO[];
  question: string;
  maxHtmlChars?: number;
  maxHistory?: number;
}

/** 只读问答上下文：项目 / 计划 / 当前版本与 HTML 片段 / 最近对话；不需要工具调用 */
export function buildChatContext(input: ChatContextInput): string {
  const maxHtml = input.maxHtmlChars ?? 12_000;
  const maxHistory = input.maxHistory ?? 6;
  const { project, plan, version, messages, question } = input;
  const lines: string[] = [];
  lines.push('以下是当前项目上下文：');
  lines.push(`项目：${project.title}`);
  lines.push(`原始需求：${project.initialPrompt}`);
  lines.push(`当前状态：${project.status} · 版本数：${project.versionCount}`);

  if (plan) {
    const planData = plan.plan;
    lines.push('');
    lines.push(`产品方案（v${plan.version} · ${plan.status}）：`);
    lines.push(`标题：${planData.title}`);
    lines.push(`简介：${planData.summary}`);
    if (planData.features.length > 0) {
      lines.push('功能：');
      for (const f of planData.features) lines.push(`- ${f}`);
    }
    if (planData.interactions && planData.interactions.length > 0) {
      lines.push('交互要点：');
      for (const f of planData.interactions) lines.push(`- ${f}`);
    }
    if (planData.blueprint) {
      const bp = planData.blueprint;
      if (bp.pages.length > 0) lines.push(`页面：${bp.pages.map((p) => `${p.name}（${p.purpose}）`).join('；')}`);
      if (bp.dataModel.length > 0)
        lines.push(`数据：${bp.dataModel.map((d) => `${d.name}(${d.fields.join('/')})`).join('；')}`);
      if (bp.interactions.length > 0)
        lines.push(`交互：${bp.interactions.map((i) => `${i.name}：${i.behavior}`).join('；')}`);
    }
  } else {
    lines.push('产品方案：暂无');
  }

  if (version) {
    lines.push('');
    lines.push(`当前版本：v${version.number}（${version.kind}）· ${version.summary}`);
    const html = version.html || '';
    const truncated = html.length > maxHtml;
    const shown = truncated ? `${html.slice(0, maxHtml)}\n<!-- 后续代码已省略（共 ${html.length} 字符） -->` : html;
    lines.push(`当前应用 HTML（${html.length} 字符${truncated ? '，已截断' : ''}）：`);
    lines.push('```html');
    lines.push(shown);
    lines.push('```');
  } else {
    lines.push('');
    lines.push('当前版本：暂无');
  }

  const history = messages
    .filter((m) => m.kind === 'chat' || m.kind === 'edit' || m.kind === 'result')
    .slice(-Math.max(0, maxHistory));
  if (history.length > 0) {
    lines.push('');
    lines.push('最近对话：');
    for (const m of history) {
      const who = m.role === 'user' ? '用户' : 'Mike';
      const content = m.content.length > 400 ? `${m.content.slice(0, 400)}…` : m.content;
      lines.push(`${who}：${content}`);
    }
  }

  lines.push('');
  lines.push(`用户的问题：${question}`);
  return lines.join('\n');
}

/** 从 Mock 对话上下文中提取问题（供 Mock Provider 生成回复） */
export function extractMockQuestion(prompt: string): string {
  const m = /用户的问题：([\s\S]*)$/.exec(prompt);
  return (m ? m[1] : prompt).trim();
}
