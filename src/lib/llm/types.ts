export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type ChatPurpose =
  | 'triage'
  | 'plan'
  | 'blueprint'
  | 'build'
  | 'edit'
  | 'heal'
  | 'intent'
  | 'chat'
  | 'home_intent'
  | 'home_chat'
  | 'refine';

export type ChatChunk =
  { type: 'text'; text: string } | { type: 'usage'; promptTokens: number; completionTokens: number };

export interface ChatRequest {
  purpose: ChatPurpose;
  model: string;
  messages: ChatMessage[];
  maxOutputTokens: number;
  signal?: AbortSignal;
}

export interface LLMProvider {
  name: string;
  streamChat(req: ChatRequest): AsyncGenerator<ChatChunk>;
}
