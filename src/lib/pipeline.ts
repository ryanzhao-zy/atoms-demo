import type { Store } from './store/types.ts';
import type { ChatMessage, LLMProvider } from './llm/types.ts';
import type { Plan, ProjectDTO, SSEEvent } from './types.ts';
import { AGENT_LABELS } from './types.ts';
import { extractHtml, isUsableApp, normalizeDocument } from './html.ts';
import { toErrorMessage, truncate } from './errors.ts';
import {
  BUILDER_SYSTEM,
  EDIT_SYSTEM,
  HEAL_SYSTEM,
  PLANNER_SYSTEM,
  buildUserMessage,
  deriveFallbackTitle,
  editUserMessage,
  healUserMessage,
} from './llm/prompts.ts';

export interface PipelineDeps {
  store: Store;
  provider: LLMProvider;
  model: string;
  plannerModel: string;
}

export type Emit = (event: SSEEvent) => void;

interface StreamResult {
  text: string;
  promptTokens: number;
  completionTokens: number;
}

function envNum(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

async function collectStream(
  deps: PipelineDeps,
  req: { purpose: 'plan' | 'build' | 'edit' | 'heal'; model: string; messages: ChatMessage[]; maxOutputTokens: number; signal?: AbortSignal },
  onText?: (chunk: string) => void,
): Promise<StreamResult> {
  let text = '';
  let promptTokens = 0;
  let completionTokens = 0;
  for await (const chunk of deps.provider.streamChat(req)) {
    if (chunk.type === 'text') {
      text += chunk.text;
      onText?.(chunk.text);
    } else {
      promptTokens = chunk.promptTokens;
      completionTokens = chunk.completionTokens;
    }
  }
  if (completionTokens === 0) completionTokens = Math.ceil(text.length / 2.5);
  if (promptTokens === 0) promptTokens = Math.ceil(req.messages.reduce((n, m) => n + m.content.length, 0) / 3);
  return { text, promptTokens, completionTokens };
}

/** 解析 Planner 返回的 JSON；任何字段缺失都走兜底，不抛错 */
export function parsePlan(raw: string, prompt: string): Plan {
  const fallback: Plan = { title: deriveFallbackTitle(prompt), summary: truncate(prompt, 40), features: [] };
  const cleaned = raw.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return fallback;
  try {
    const obj = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim().slice(0, 20) : fallback.title;
    const summary = typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary.trim().slice(0, 60) : fallback.summary;
    const features = Array.isArray(obj.features)
      ? obj.features.filter((f): f is string => typeof f === 'string' && f.trim().length > 0).map((f) => f.trim().slice(0, 24)).slice(0, 6)
      : [];
    return { title, summary, features };
  } catch {
    return fallback;
  }
}

/** 抽取 + 归一化 + 校验，产出可直接入库/渲染的 HTML */
export function finalizeHtml(raw: string): string {
  const extracted = extractHtml(raw);
  if (!extracted) throw new Error('模型没有返回有效的 HTML 代码，请重试');
  const html = normalizeDocument(extracted);
  if (!isUsableApp(html)) throw new Error('模型返回的 HTML 不完整，请重试');
  return html;
}

// ─── 初始生成：Planner → Builder → 持久化 ──────────────────────────────────────

export async function runInitialGeneration(
  deps: PipelineDeps,
  project: ProjectDTO,
  prompt: string,
  emit: Emit,
  signal: AbortSignal,
): Promise<void> {
  const startedAt = Date.now();
  const { store } = deps;
  try {
    // 1) Planner
    emit({ type: 'stage', agent: 'planner', status: 'start', label: AGENT_LABELS.planner });
    let plan: Plan;
    let planTokensIn = 0;
    let planTokensOut = 0;
    try {
      const planRes = await collectStream(deps, {
        purpose: 'plan',
        model: deps.plannerModel,
        messages: [
          { role: 'system', content: PLANNER_SYSTEM },
          { role: 'user', content: `用户需求：${prompt}` },
        ],
        maxOutputTokens: 800,
        signal,
      });
      planTokensIn = planRes.promptTokens;
      planTokensOut = planRes.completionTokens;
      plan = parsePlan(planRes.text, prompt);
    } catch (err) {
      if (isAbortError(err)) throw err;
      // 规划失败不阻断主流程
      plan = { title: deriveFallbackTitle(prompt), summary: truncate(prompt, 40), features: [] };
    }
    emit({ type: 'plan', plan });
    await store.addMessage({ projectId: project.id, role: 'assistant', kind: 'plan', content: JSON.stringify(plan) });
    await store.updateProject(project.id, { title: plan.title });
    emit({ type: 'project', project: { id: project.id, slug: project.slug, title: plan.title } });
    emit({ type: 'stage', agent: 'planner', status: 'done', label: AGENT_LABELS.planner });

    // 2) Builder
    emit({ type: 'stage', agent: 'builder', status: 'start', label: AGENT_LABELS.builder });
    const build = await collectStream(
      deps,
      {
        purpose: 'build',
        model: deps.model,
        messages: [
          { role: 'system', content: BUILDER_SYSTEM },
          { role: 'user', content: buildUserMessage(prompt, plan) },
        ],
        maxOutputTokens: envNum('LLM_MAX_OUTPUT_TOKENS', 8192),
        signal,
      },
      (text) => emit({ type: 'delta', agent: 'builder', text }),
    );
    const html = finalizeHtml(build.text);
    const durationMs = Date.now() - startedAt;

    // 3) 持久化
    const version = await store.addVersion({
      projectId: project.id,
      kind: 'initial',
      html,
      summary: plan.summary || '初始版本',
      plan,
      model: deps.model,
      promptTokens: build.promptTokens + planTokensIn,
      completionTokens: build.completionTokens + planTokensOut,
      durationMs,
    });
    await store.updateProject(project.id, { status: 'ready', currentVersionId: version.id, title: plan.title });
    await store.addMessage({
      projectId: project.id,
      role: 'assistant',
      kind: 'result',
      content: `已生成 v${version.number} · ${plan.title}`,
      versionId: version.id,
    });

    emit({ type: 'stage', agent: 'builder', status: 'done', label: AGENT_LABELS.builder });
    emit({ type: 'version', version: { ...version, html } });
    emit({ type: 'done', projectId: project.id, status: 'ready' });
  } catch (err) {
    const message = toErrorMessage(err);
    await store.updateProject(project.id, { status: 'error' }).catch(() => {});
    emit({ type: 'error', message });
    emit({ type: 'done', projectId: project.id, status: 'error' });
  }
}

// ─── 迭代修改：基于当前版本生成完整新 HTML ────────────────────────────────────

export async function runEdit(
  deps: PipelineDeps,
  project: ProjectDTO,
  instruction: string,
  emit: Emit,
  signal: AbortSignal,
): Promise<void> {
  const startedAt = Date.now();
  const { store } = deps;
  const hasBase = Boolean(project.currentVersionId);
  try {
    const current = project.currentVersionId ? await store.getVersion(project.currentVersionId) : null;
    if (!current) throw new Error('当前项目还没有可修改的版本');

    await store.addMessage({ projectId: project.id, role: 'user', kind: 'edit', content: instruction });
    emit({ type: 'stage', agent: 'editor', status: 'start', label: AGENT_LABELS.editor });

    const res = await collectStream(
      deps,
      {
        purpose: 'edit',
        model: deps.model,
        messages: [
          { role: 'system', content: EDIT_SYSTEM },
          { role: 'user', content: editUserMessage(current.html, instruction) },
        ],
        maxOutputTokens: envNum('LLM_MAX_OUTPUT_TOKENS', 8192),
        signal,
      },
      (text) => emit({ type: 'delta', agent: 'editor', text }),
    );
    const html = finalizeHtml(res.text);
    const durationMs = Date.now() - startedAt;

    const version = await store.addVersion({
      projectId: project.id,
      kind: 'edit',
      html,
      summary: `已更新：${truncate(instruction, 26)}`,
      model: deps.model,
      promptTokens: res.promptTokens,
      completionTokens: res.completionTokens,
      durationMs,
      parentId: current.id,
    });
    await store.updateProject(project.id, { status: 'ready', currentVersionId: version.id });
    await store.addMessage({
      projectId: project.id,
      role: 'assistant',
      kind: 'result',
      content: `已更新为 v${version.number} · ${truncate(instruction, 26)}`,
      versionId: version.id,
    });

    emit({ type: 'stage', agent: 'editor', status: 'done', label: AGENT_LABELS.editor });
    emit({ type: 'version', version: { ...version, html } });
    emit({ type: 'done', projectId: project.id, status: 'ready' });
  } catch (err) {
    const message = toErrorMessage(err);
    await store.updateProject(project.id, { status: hasBase ? 'ready' : 'error' }).catch(() => {});
    emit({ type: 'error', message });
    emit({ type: 'done', projectId: project.id, status: hasBase ? 'ready' : 'error' });
  }
}

// ─── 自愈：运行时报错 → 最小修复 → 新版本（每个版本最多 1 次） ─────────────────────

export async function runHeal(
  deps: PipelineDeps,
  project: ProjectDTO,
  error: { message: string; stack?: string },
  emit: Emit,
  signal: AbortSignal,
): Promise<void> {
  const startedAt = Date.now();
  const { store } = deps;
  const hasBase = Boolean(project.currentVersionId);
  try {
    const current = project.currentVersionId ? await store.getVersion(project.currentVersionId) : null;
    if (!current) throw new Error('当前项目还没有可修复的版本');

    // 熔断：修复版本本身不再自动修复；同一版本只修复一次，避免死循环烧额度
    if (current.kind === 'heal' || (await store.hasHealChild(current.id))) {
      await store.updateProject(project.id, { status: 'ready' });
      emit({ type: 'error', message: '该版本已自动修复过一次，不再重复尝试。' });
      emit({ type: 'done', projectId: project.id, status: 'ready' });
      return;
    }

    await store.addMessage({
      projectId: project.id,
      role: 'user',
      kind: 'heal',
      content: `运行时错误：${truncate(error.message, 300)}`,
    });
    emit({ type: 'stage', agent: 'healer', status: 'start', label: AGENT_LABELS.healer });

    const res = await collectStream(
      deps,
      {
        purpose: 'heal',
        model: deps.model,
        messages: [
          { role: 'system', content: HEAL_SYSTEM },
          { role: 'user', content: healUserMessage(current.html, error) },
        ],
        maxOutputTokens: envNum('LLM_MAX_OUTPUT_TOKENS', 8192),
        signal,
      },
      (text) => emit({ type: 'delta', agent: 'healer', text }),
    );
    const html = finalizeHtml(res.text);
    const durationMs = Date.now() - startedAt;

    const version = await store.addVersion({
      projectId: project.id,
      kind: 'heal',
      html,
      summary: `自动修复：${truncate(error.message, 26)}`,
      model: deps.model,
      promptTokens: res.promptTokens,
      completionTokens: res.completionTokens,
      durationMs,
      parentId: current.id,
    });
    await store.updateProject(project.id, { status: 'ready', currentVersionId: version.id });
    await store.addMessage({
      projectId: project.id,
      role: 'assistant',
      kind: 'result',
      content: `已自动修复为 v${version.number}`,
      versionId: version.id,
    });

    emit({ type: 'stage', agent: 'healer', status: 'done', label: AGENT_LABELS.healer });
    emit({ type: 'version', version: { ...version, html } });
    emit({ type: 'done', projectId: project.id, status: 'ready' });
  } catch (err) {
    const message = toErrorMessage(err);
    await store.updateProject(project.id, { status: hasBase ? 'ready' : 'error' }).catch(() => {});
    emit({ type: 'error', message });
    emit({ type: 'done', projectId: project.id, status: hasBase ? 'ready' : 'error' });
  }
}
