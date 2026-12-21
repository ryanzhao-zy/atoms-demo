import type { ChatMessage, ChatPurpose } from '../llm/types.ts';
import type { Blueprint, ModelRole, Plan, TriageResult, VerifyIssue } from '../types.ts';

// ─── 调试工具台的共享类型（服务端与客户端只用类型，不打包运行时）──────────────────

export type DebugAgentKey = 'mike' | 'emma' | 'bob' | 'alex' | 'editor' | 'healer';
export type DebugNeed = 'plan' | 'html' | 'instruction' | 'error';

export interface DebugAgentMeta {
  key: DebugAgentKey;
  name: string;
  label: string;
  role: string;
  purpose: ChatPurpose;
  modelRole: ModelRole;
  maxOutputTokens: number;
  description: string;
  needs: DebugNeed[];
}

export interface DebugContextInput {
  agent: DebugAgentKey;
  prompt?: string | null;
  plan?: Plan | null;
  currentHtml?: string | null;
  instruction?: string | null;
  errorMessage?: string | null;
  errorStack?: string | null;
}

export interface DebugContext {
  agent: DebugAgentKey;
  name: string;
  label: string;
  role: string;
  purpose: ChatPurpose;
  modelRole: ModelRole;
  maxOutputTokens: number;
  promptVersion: string;
  system: string;
  user: string;
  messages: ChatMessage[];
  contextParts: string[];
  stats: { systemChars: number; userChars: number; totalChars: number; estPromptTokens: number };
}

export type DebugAnalysis =
  | { kind: 'triage'; parsed: TriageResult }
  | { kind: 'plan'; parsed: Plan }
  | { kind: 'blueprint'; parsed: Blueprint | null }
  | { kind: 'html'; extracted: boolean; ok: boolean; issues: VerifyIssue[]; htmlChars: number; bytes: number };

export interface DebugUsage {
  promptTokens: number;
  completionTokens: number;
  costEst: number;
}

export interface DebugRunResponse {
  ok: boolean;
  error: { code: string; message: string } | null;
  agent: DebugAgentKey;
  purpose: ChatPurpose;
  model: string;
  modelRole: ModelRole;
  promptVersion: string;
  overridden: { system: boolean; user: boolean };
  maxOutputTokens: number;
  text: string;
  usage: DebugUsage;
  durationMs: number;
  ttftMs: number;
  result: DebugAnalysis | null;
}

export interface DebugMetaResponse {
  promptVersion: string;
  llm: { mode: 'mock' | 'live'; model: string };
  agents: (DebugAgentMeta & { model: string })[];
  evalPrompts: { id: string; prompt: string }[];
  samples: { prompt: string; plan: string; html: string; instruction: string; error: string };
}
