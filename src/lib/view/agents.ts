import type { AgentId } from '../types.ts';

/**
 * Agent 人格设定（前端展示用）：名字 / 角色 / 角色色 / 思考与完成态微文案。
 * 纯数据模块，Node 单测与组件共用；不依赖 DOM。
 */
export interface AgentMeta {
  id: AgentId;
  name: string;
  role: string;
  /** 角色主色（用于描边 / 轨道 / 高亮） */
  color: string;
  /** 头像 / 徽标渐变底 */
  gradient: string;
  thinking: string;
  done: string;
}

const FALLBACK = {
  name: 'Agent',
  role: '助手',
  color: '#9b9bad',
  gradient: 'linear-gradient(135deg,#3a3a52,#232332)',
  thinking: '正在处理…',
  done: '完成',
};

export const AGENT_META: Record<AgentId, AgentMeta> = {
  mike: {
    id: 'mike',
    name: 'Mike',
    role: '分诊 · 组队',
    color: '#22d3ee',
    gradient: 'linear-gradient(135deg,#0e7490,#22d3ee)',
    thinking: '让我看看谁来搭把手…',
    done: '小队就位',
  },
  emma: {
    id: 'emma',
    name: 'Emma',
    role: '产品规划',
    color: '#a78bfa',
    gradient: 'linear-gradient(135deg,#6d5bd0,#a78bfa)',
    thinking: '把想法写成一页纸…',
    done: '方案成形',
  },
  bob: {
    id: 'bob',
    name: 'Bob',
    role: '架构蓝图',
    color: '#60a5fa',
    gradient: 'linear-gradient(135deg,#2563eb,#60a5fa)',
    thinking: '画一下页面和数据流…',
    done: '蓝图就绪',
  },
  alex: {
    id: 'alex',
    name: 'Alex',
    role: '全栈构建',
    color: '#8b6cff',
    gradient: 'linear-gradient(100deg,#7c5cff,#22b8d6)',
    thinking: '开始搭界面，先搭骨架…',
    done: '已交卷，等自检',
  },
  editor: {
    id: 'editor',
    name: 'Alex',
    role: '迭代修改',
    color: '#38bdf8',
    gradient: 'linear-gradient(100deg,#7c5cff,#22b8d6)',
    thinking: '正在按你的要求修改…',
    done: '修改完成',
  },
  healer: {
    id: 'healer',
    name: 'Healer',
    role: '自动修复',
    color: '#34d399',
    gradient: 'linear-gradient(135deg,#059669,#34d399)',
    thinking: '别担心，我来修…',
    done: '修好了',
  },
  judge: { ...FALLBACK, id: 'judge', name: 'Judge', role: '评审' },
  iris: { ...FALLBACK, id: 'iris', name: 'Iris', role: '深度调研' },
  sarah: { ...FALLBACK, id: 'sarah', name: 'Sarah', role: 'SEO' },
  adrian: { ...FALLBACK, id: 'adrian', name: 'Adrian', role: '投放' },
  david: { ...FALLBACK, id: 'david', name: 'David', role: '数据分析' },
};

export function agentMeta(id: AgentId | null | undefined): AgentMeta {
  if (!id) return { ...FALLBACK, id: 'mike' };
  return AGENT_META[id] ?? { ...FALLBACK, id };
}
