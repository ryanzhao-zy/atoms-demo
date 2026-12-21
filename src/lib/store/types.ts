import type {
  MessageDTO,
  MessageKind,
  MessageRole,
  Plan,
  ProjectDTO,
  ProjectStatus,
  VersionDTO,
  VersionKind,
  VersionMetaDTO,
} from '../types.ts';

export interface CreateProjectInput {
  id: string;
  slug: string;
  owner: string;
  title: string;
  initialPrompt: string;
  status?: ProjectStatus;
  isSeed?: boolean;
  now?: number;
}

export interface UpdateProjectPatch {
  title?: string;
  status?: ProjectStatus;
  currentVersionId?: string | null;
}

export interface AddMessageInput {
  id?: string;
  projectId: string;
  role: MessageRole;
  kind: MessageKind;
  content: string;
  versionId?: string | null;
  now?: number;
}

export interface AddVersionInput {
  id?: string;
  projectId: string;
  kind: VersionKind;
  html: string;
  summary: string;
  plan?: Plan | null;
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
  durationMs?: number;
  parentId?: string | null;
  now?: number;
}

/**
 * 持久化仓储的统一接口（全部异步）。
 * 两套实现：SQLite（本地/单机）与 PostgreSQL（云端/容器）。
 * 业务层（pipeline / routes / pages）只依赖这个接口，不感知底层数据库。
 */
export interface Store {
  createProject(input: CreateProjectInput): Promise<ProjectDTO>;
  getProject(id: string): Promise<ProjectDTO | null>;
  getProjectBySlug(slug: string): Promise<ProjectDTO | null>;
  updateProject(id: string, patch: UpdateProjectPatch, now?: number): Promise<void>;
  deleteProject(id: string): Promise<void>;
  listProjectsByOwner(owner: string, limit?: number): Promise<ProjectDTO[]>;
  listSeedProjects(limit?: number): Promise<ProjectDTO[]>;

  addMessage(input: AddMessageInput): Promise<MessageDTO>;
  listMessages(projectId: string): Promise<MessageDTO[]>;

  addVersion(input: AddVersionInput): Promise<VersionMetaDTO>;
  getVersion(id: string): Promise<VersionDTO | null>;
  getVersionMeta(id: string): Promise<VersionMetaDTO | null>;
  listVersions(projectId: string): Promise<VersionMetaDTO[]>;
  hasHealChild(versionId: string): Promise<boolean>;

  /** 连通性检查（健康检查接口使用） */
  ping(): Promise<void>;
}
