import type { AgentId, ArtifactType, ModelRole, ToolName } from '../types.ts';

export type AgentTrigger =
  | { kind: 'lead'; by: 'mike'; when: 'create' | 'replan' | 'resume' }
  | { kind: 'event'; on: 'plan.approved' | 'verify.failed.runtime' | 'user.edit' };

export interface AgentSpec {
  id: AgentId;
  name: string;
  duty: string;
  trigger: AgentTrigger;
  inputs: string[];
  output: ArtifactType;
  tools: ToolName[];
  modelRole: ModelRole;
  loop: 'bounded-tool-loop';
}

/** v1.0 角色注册表（ADR-002 §3.1）：白名单工具 + 唯一主产物 */
export const AGENT_SPECS: Record<'mike' | 'emma' | 'bob' | 'alex' | 'editor' | 'healer', AgentSpec> = {
  mike: {
    id: 'mike',
    name: 'Mike',
    duty: '团队负责人：分诊、组队、发起审批、汇总',
    trigger: { kind: 'lead', by: 'mike', when: 'create' },
    inputs: ['UserPrompt'],
    output: 'TriageResult',
    tools: ['project.read'],
    modelRole: 'fast',
    loop: 'bounded-tool-loop',
  },
  emma: {
    id: 'emma',
    name: 'Emma',
    duty: '产品经理：把想法收敛为可执行规格 / 计划',
    trigger: { kind: 'lead', by: 'mike', when: 'create' },
    inputs: ['Brief'],
    output: 'Plan',
    tools: ['project.read'],
    modelRole: 'fast',
    loop: 'bounded-tool-loop',
  },
  bob: {
    id: 'bob',
    name: 'Bob',
    duty: '架构师：复杂需求的页面 / 数据 / 交互蓝图',
    trigger: { kind: 'lead', by: 'mike', when: 'create' },
    inputs: ['Brief', 'Plan'],
    output: 'Blueprint',
    tools: ['project.read'],
    modelRole: 'fast',
    loop: 'bounded-tool-loop',
  },
  alex: {
    id: 'alex',
    name: 'Alex',
    duty: '工程师：实现应用；根据校验 / 探测观察结果重写或修复',
    trigger: { kind: 'event', on: 'plan.approved' },
    inputs: ['Plan'],
    output: 'AppArtifact',
    tools: ['project.read', 'app.write', 'html.validate', 'runtime.probe'],
    modelRole: 'coder',
    loop: 'bounded-tool-loop',
  },
  editor: {
    id: 'editor',
    name: 'Alex',
    duty: '迭代：按修改要求生成新版本',
    trigger: { kind: 'event', on: 'user.edit' },
    inputs: ['AppArtifact', 'Instruction'],
    output: 'AppArtifact',
    tools: ['project.read', 'app.write', 'html.validate', 'runtime.probe'],
    modelRole: 'coder',
    loop: 'bounded-tool-loop',
  },
  healer: {
    id: 'healer',
    name: 'Healer',
    duty: '修复分支：依据错误 + 上下文定位根因并最小修复',
    trigger: { kind: 'event', on: 'verify.failed.runtime' },
    inputs: ['AppArtifact', 'VerifyReport', 'Brief'],
    output: 'AppArtifact',
    tools: ['project.read', 'app.write', 'html.validate', 'runtime.probe'],
    modelRole: 'coder',
    loop: 'bounded-tool-loop',
  },
};

export function canUseTool(agent: AgentId, tool: ToolName): boolean {
  const spec = (AGENT_SPECS as Record<string, AgentSpec | undefined>)[agent];
  return Boolean(spec && spec.tools.includes(tool));
}
