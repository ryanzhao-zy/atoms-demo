export type AgentId = 'planner' | 'builder' | 'editor' | 'healer';
export type VersionKind = 'initial' | 'edit' | 'heal';
export type ProjectStatus = 'generating' | 'ready' | 'error';
export type MessageRole = 'user' | 'assistant';
export type MessageKind = 'prompt' | 'edit' | 'heal' | 'plan' | 'result';

export interface Plan {
  title: string;
  summary: string;
  features: string[];
}

export interface ProjectDTO {
  id: string;
  slug: string;
  owner: string;
  title: string;
  initialPrompt: string;
  status: ProjectStatus;
  currentVersionId: string | null;
  isSeed: boolean;
  createdAt: number;
  updatedAt: number;
  versionCount: number;
}

export interface MessageDTO {
  id: string;
  projectId: string;
  role: MessageRole;
  kind: MessageKind;
  content: string;
  versionId: string | null;
  createdAt: number;
}

export interface VersionMetaDTO {
  id: string;
  projectId: string;
  number: number;
  kind: VersionKind;
  summary: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  durationMs: number;
  parentId: string | null;
  createdAt: number;
}

export interface VersionDTO extends VersionMetaDTO {
  html: string;
}

export interface ProjectDetailDTO {
  project: ProjectDTO;
  messages: MessageDTO[];
  versions: VersionMetaDTO[];
}

/** SSE 事件协议：一次生成请求内按顺序推送 */
export type SSEEvent =
  | { type: 'project'; project: { id: string; slug: string; title: string } }
  | { type: 'stage'; agent: AgentId; status: 'start' | 'done'; label: string }
  | { type: 'delta'; agent: AgentId; text: string }
  | { type: 'plan'; plan: Plan }
  | { type: 'version'; version: VersionDTO }
  | { type: 'error'; message: string }
  | { type: 'done'; projectId: string; status: ProjectStatus };

export const AGENT_LABELS: Record<AgentId, string> = {
  planner: '产品规划',
  builder: '全栈构建',
  editor: '迭代修改',
  healer: '自动修复',
};

export const AGENT_NAMES: Record<AgentId, string> = {
  planner: 'Emma',
  builder: 'Alex',
  editor: 'Alex',
  healer: 'Healer',
};
