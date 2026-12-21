import type { Plan } from '../types.ts';
import { AGENT_LABELS } from '../types.ts';
import type { ChatMessage } from '../llm/types.ts';
import { PROMPT_VERSION, llmMaxOutputTokens } from '../contracts/policy.ts';
import { parseBlueprint, validatePlanInput } from '../contracts/validate.ts';
import {
  BOB_SYSTEM,
  BUILDER_SYSTEM,
  EDIT_SYSTEM,
  EMMA_SYSTEM,
  HEAL_SYSTEM,
  MIKE_SYSTEM,
  buildUserMessage,
  editUserMessage,
  healUserMessage,
} from '../llm/prompts.ts';
import type { DebugAgentKey, DebugAgentMeta, DebugContext, DebugContextInput } from './types.ts';

/**
 * 调试工具台 · 上下文装配（纯函数）
 *
 * 与 src/lib/agents/orchestrator.ts 中每个阶段的真实调用逐项对齐：
 * - 同一组 system prompt 常量与 user message 构造函数（单一事实源在 prompts.ts）；
 * - 同样的 purpose / modelRole / maxOutputTokens（policy.ts）。
 * 改编排上下文时这里应同步（debug.test.ts 守护关键结构）。
 */

export const DEBUG_AGENT_KEYS: DebugAgentKey[] = ['mike', 'emma', 'bob', 'alex', 'editor', 'healer'];

export const DEFAULT_DEBUG_PROMPT = '做一个极简待办清单，支持分类、状态筛选和进度统计';

export const SAMPLE_PLAN: Plan = {
  title: '极简待办',
  summary: '添加待办、按状态筛选并查看完成进度',
  features: ['添加 / 完成 / 删除待办', '按全部 / 未完成 / 已完成筛选', '顶部显示完成进度统计'],
  interactions: ['回车快速添加', '空列表给出引导文案', '删除前页面内确认'],
};

export const SAMPLE_PLAN_JSON = JSON.stringify(SAMPLE_PLAN, null, 2);
export const SAMPLE_INSTRUCTION = '把主题色改成绿色，并在页面标题下方加一行副标题「由 Nucleus 生成」';
export const SAMPLE_ERROR = 'ReferenceError: renderList is not defined（浏览器运行时错误）';

/** 示例应用：一个能通过静态契约校验的极简待办；脚本里故意留了未定义函数 renderList()，方便在 Healer / Editor 视图里演示报错上下文 */
export const SAMPLE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>极简待办</title>
  <style>
    :root { --accent: #6d5efc; --bg: #f6f7fb; --card: #ffffff; --text: #1c1c28; --muted: #6b6b80; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, "PingFang SC", sans-serif; }
    .app { max-width: 520px; margin: 0 auto; background: var(--card); border-radius: 16px; padding: 24px; box-shadow: 0 12px 32px -18px rgba(28, 28, 40, .35); }
    h1 { margin: 0 0 4px; font-size: 22px; }
    .sub { margin: 0 0 18px; color: var(--muted); font-size: 13px; }
    .row { display: flex; gap: 8px; }
    input { flex: 1; min-width: 0; padding: 10px 12px; border: 1px solid #ddd; border-radius: 10px; font-size: 14px; }
    button { padding: 10px 14px; border: 0; border-radius: 10px; background: var(--accent); color: #fff; font-size: 14px; cursor: pointer; }
    button.ghost { background: #ececf6; color: var(--text); }
    .tabs { display: flex; gap: 8px; margin: 16px 0 8px; }
    .tabs button { padding: 6px 12px; font-size: 12px; border-radius: 999px; background: #ececf6; color: var(--muted); }
    .tabs button.active { background: var(--accent); color: #fff; }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 4px; border-bottom: 1px solid #f0f0f6; font-size: 14px; }
    li.done span { color: var(--muted); text-decoration: line-through; }
    .empty { justify-content: center; padding: 24px 0; color: var(--muted); font-size: 13px; }
  </style>
</head>
<body>
  <main class="app">
    <h1>极简待办</h1>
    <p class="sub" id="progress">共 0 项</p>
    <div class="row">
      <input id="input" placeholder="想做点什么？回车快速添加">
      <button id="add" type="button">添加</button>
    </div>
    <div class="tabs">
      <button id="tab-all" type="button" class="active">全部</button>
      <button id="tab-active" type="button">未完成</button>
      <button id="tab-clear" type="button" class="ghost">清空</button>
    </div>
    <ul id="list"></ul>
  </main>
  <script>
    var KEY = 'nucleus.sample.todos';
    var items = [];
    var filter = 'all';
    try { items = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { items = []; }

    function save() {
      try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) {}
    }

    function render() {
      var list = document.getElementById('list');
      var shown = items.filter(function (t) { return filter === 'all' || (filter === 'active' && !t.done); });
      if (shown.length === 0) { list.innerHTML = '<li class="empty"><span>暂无待办，先添加一条吧</span></li>'; }
      else {
        list.innerHTML = shown.map(function (t) {
          return '<li class="' + (t.done ? 'done' : '') + '"><span>' + t.text + '</span>' +
            '<button type="button" data-id="' + t.id + '">' + (t.done ? '撤销' : '完成') + '</button></li>';
        }).join('');
      }
      document.getElementById('progress').textContent = '共 ' + items.length + ' 项 · 已完成 ' + items.filter(function (t) { return t.done; }).length + ' 项';
    }

    document.getElementById('add').onclick = function () {
      var input = document.getElementById('input');
      var text = (input.value || '').trim();
      if (!text) { input.focus(); return; }
      items.push({ id: Date.now(), text: text, done: false });
      input.value = '';
      save();
      renderList(); // 故意保留的运行时错误：renderList 未定义（Healer / Editor 调试场景）
    };

    document.getElementById('input').onkeydown = function (e) { if (e.key === 'Enter') document.getElementById('add').click(); };
    document.getElementById('tab-all').onclick = function () { filter = 'all'; render(); };
    document.getElementById('tab-active').onclick = function () { filter = 'active'; render(); };
    document.getElementById('tab-clear').onclick = function () { items = []; save(); render(); };
    document.getElementById('list').onclick = function (e) {
      var id = e.target && e.target.getAttribute ? e.target.getAttribute('data-id') : null;
      if (!id) return;
      items.forEach(function (t) { if (String(t.id) === id) t.done = !t.done; });
      save(); render();
    };

    render();
  </script>
</body>
</html>`;

const AGENT_BASE: DebugAgentMeta[] = [
  {
    key: 'mike',
    name: 'Mike',
    label: AGENT_LABELS.mike,
    role: '团队负责人',
    purpose: 'triage',
    modelRole: 'fast',
    maxOutputTokens: 600,
    description: '输入用户需求 → 判断复杂度，决定需要哪些专家上场（TriageResult JSON）',
    needs: [],
  },
  {
    key: 'emma',
    name: 'Emma',
    label: AGENT_LABELS.emma,
    role: '产品经理',
    purpose: 'plan',
    modelRole: 'fast',
    maxOutputTokens: 800,
    description: '输入用户需求 → 收敛成单页应用的最小可行方案（Plan JSON）',
    needs: [],
  },
  {
    key: 'bob',
    name: 'Bob',
    label: AGENT_LABELS.bob,
    role: '架构师',
    purpose: 'blueprint',
    modelRole: 'fast',
    maxOutputTokens: 1200,
    description: '输入用户需求 + 产品计划 JSON → 输出页面 / 数据 / 交互蓝图（仅 complex 需求上场）',
    needs: ['plan'],
  },
  {
    key: 'alex',
    name: 'Alex',
    label: AGENT_LABELS.alex,
    role: '工程师',
    purpose: 'build',
    modelRole: 'coder',
    // 0 = 运行时取 llmMaxOutputTokens()（env 可调）
    maxOutputTokens: 0,
    description: '输入用户需求 + 产品方案（buildUserMessage）→ 从零生成完整单文件 HTML',
    needs: ['plan'],
  },
  {
    key: 'editor',
    name: 'Editor',
    label: AGENT_LABELS.editor,
    role: '工程师 · 迭代',
    purpose: 'edit',
    modelRole: 'coder',
    maxOutputTokens: 0,
    description: '输入当前应用 HTML + 修改指令（editUserMessage）→ 输出修改后的完整 HTML',
    needs: ['html', 'instruction'],
  },
  {
    key: 'healer',
    name: 'Healer',
    label: AGENT_LABELS.healer,
    role: '修复分支',
    purpose: 'heal',
    modelRole: 'coder',
    maxOutputTokens: 0,
    description: '输入当前应用 HTML + 校验 / 运行错误（healUserMessage）→ 输出修复后的完整 HTML',
    needs: ['html', 'error'],
  },
];

export function isDebugAgentKey(value: unknown): value is DebugAgentKey {
  return typeof value === 'string' && (DEBUG_AGENT_KEYS as string[]).includes(value);
}

/** 返回带当前 env 解析结果的 agent 列表（alex / editor / healer 的 maxOutputTokens 跟随 LLM_MAX_OUTPUT_TOKENS） */
export function getDebugAgents(): DebugAgentMeta[] {
  const maxOut = llmMaxOutputTokens();
  return AGENT_BASE.map((a) => ({ ...a, maxOutputTokens: a.maxOutputTokens > 0 ? a.maxOutputTokens : maxOut }));
}

export function getDebugAgent(key: string): DebugAgentMeta | null {
  return getDebugAgents().find((a) => a.key === key) ?? null;
}

/** 与 runs.ts 里 usage 缺失时的兜底口径一致：约 3 字符 ≈ 1 token（粗估，真实以模型 usage 为准） */
export function estimatePromptTokensFromChars(chars: number): number {
  return Math.ceil(chars / 3);
}

/** 调试台里的 Plan 输入：接受对象（或已解析的 JSON），保留可选 blueprint */
export function normalizeDebugPlan(input: unknown): Plan | null {
  const base = validatePlanInput(input);
  if (!base) return null;
  const obj = input as Record<string, unknown>;
  const bp = obj.blueprint;
  if (bp && typeof bp === 'object') {
    try {
      const parsed = parseBlueprint(JSON.stringify(bp));
      if (parsed) base.blueprint = parsed;
    } catch {
      /* 蓝图非法则丢弃，不影响其余字段 */
    }
  }
  return base;
}

/** 按 agent 角色装配与真实编排一致的 messages（不调用模型） */
export function assembleDebugContext(input: DebugContextInput): DebugContext {
  const meta = getDebugAgent(input.agent);
  if (!meta) throw new Error(`未知 agent：${String(input.agent)}`);

  const prompt = (input.prompt ?? '').trim() || DEFAULT_DEBUG_PROMPT;
  const plan = input.plan ?? SAMPLE_PLAN;
  const html = (input.currentHtml ?? '').trim() || SAMPLE_HTML;

  let system = '';
  let user = '';
  let contextParts: string[] = ['用户需求'];

  switch (meta.key) {
    case 'mike':
      system = MIKE_SYSTEM;
      user = `用户需求：${prompt}`;
      break;
    case 'emma':
      system = EMMA_SYSTEM;
      user = `用户需求：${prompt}`;
      break;
    case 'bob':
      system = BOB_SYSTEM;
      user = `用户需求：${prompt}\n\n产品计划：\n${JSON.stringify(plan)}`;
      contextParts = ['用户需求', '产品计划（JSON）'];
      break;
    case 'alex':
      system = BUILDER_SYSTEM;
      user = buildUserMessage(prompt, plan);
      contextParts = ['用户需求', '产品方案（标题 / 简介 / 功能 / 交互 / 蓝图）'];
      break;
    case 'editor':
      system = EDIT_SYSTEM;
      user = editUserMessage(html, (input.instruction ?? '').trim() || SAMPLE_INSTRUCTION);
      contextParts = ['当前应用 HTML', '修改指令'];
      break;
    case 'healer':
      system = HEAL_SYSTEM;
      user = healUserMessage(html, {
        message: (input.errorMessage ?? '').trim() || SAMPLE_ERROR,
        stack: (input.errorStack ?? '').trim() || undefined,
      });
      contextParts = ['当前应用 HTML', '校验 / 运行错误'];
      break;
  }

  const messages: ChatMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
  const totalChars = system.length + user.length;

  return {
    agent: meta.key,
    name: meta.name,
    label: meta.label,
    role: meta.role,
    purpose: meta.purpose,
    modelRole: meta.modelRole,
    maxOutputTokens: meta.maxOutputTokens,
    promptVersion: PROMPT_VERSION,
    system,
    user,
    messages,
    contextParts,
    stats: {
      systemChars: system.length,
      userChars: user.length,
      totalChars,
      estPromptTokens: estimatePromptTokensFromChars(totalChars),
    },
  };
}
