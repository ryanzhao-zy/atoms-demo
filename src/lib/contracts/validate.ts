import type { AgentId, Blueprint, Plan, TriageComplexity, TriageResult, TriageRole } from '../types.ts';

const TRIAGE_ROLES: AgentId[] = ['emma', 'bob', 'alex'];

export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function fallbackTitle(prompt: string): string {
  const first =
    prompt
      .replace(/\s+/g, ' ')
      .trim()
      .split(/[，,。.；;！!？?\n]/)[0] ?? '';
  const cleaned = first
    .replace(
      /^(请|帮我|帮忙|我想|我要|想要)?\s*(做一个|做个|生成一个|生成|创建|开发一个|开发|写一个|搭一个|设计一个)\s*/,
      '',
    )
    .trim();
  const title = cleaned || first || '灵感小应用';
  return title.length > 12 ? title.slice(0, 12) : title;
}

function toRole(raw: unknown): TriageRole | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? (r.id.trim().toLowerCase() as AgentId) : null;
  if (!id || !TRIAGE_ROLES.includes(id)) return null;
  const reason = typeof r.reason === 'string' && r.reason.trim() ? r.reason.trim().slice(0, 60) : '负责该领域工作';
  return { id, reason };
}

export function fallbackTriage(): TriageResult {
  return {
    complexity: 'simple',
    roles: [
      { id: 'emma', reason: '把需求收敛为可执行规格' },
      { id: 'alex', reason: '实现并交付应用' },
    ],
    skipped: [],
    summary: '默认由 Emma 规划、Alex 构建',
  };
}

/** Mike 分诊输出解析：JSON 非法或字段缺失时走兜底（默认 Emma + Alex），不抛错 */
export function parseTriage(raw: string): TriageResult {
  const obj = extractJsonObject(raw);
  if (!obj) return fallbackTriage();
  const rawRoles = Array.isArray(obj.roles) ? obj.roles : [];
  const roles: TriageRole[] = [];
  for (const item of rawRoles) {
    const role = toRole(item);
    if (role && !roles.some((r) => r.id === role.id)) roles.push(role);
  }
  // 必备角色：Emma（规划）+ Alex（构建）
  if (!roles.some((r) => r.id === 'emma')) roles.unshift({ id: 'emma', reason: '把需求收敛为可执行规格' });
  if (!roles.some((r) => r.id === 'alex')) roles.push({ id: 'alex', reason: '实现并交付应用' });
  const limited = roles.slice(0, 4);
  const rawComplexity = typeof obj.complexity === 'string' ? obj.complexity.trim().toLowerCase() : '';
  const complexity: TriageComplexity =
    rawComplexity === 'complex' || rawComplexity === 'standard' || rawComplexity === 'simple'
      ? rawComplexity
      : 'simple';
  const skipped: TriageRole[] = [];
  for (const r of Array.isArray(obj.skipped) ? obj.skipped : []) {
    const role = toRole(r);
    if (role) skipped.push(role);
  }
  const summary =
    typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary.trim().slice(0, 120) : '已按需组建团队';
  return { complexity, roles: limited, skipped, summary };
}

/** Emma 计划输出解析：任何字段缺失走兜底，不抛错 */
export function parsePlan(raw: string, prompt: string): Plan {
  const fallback: Plan = { title: fallbackTitle(prompt), summary: prompt.slice(0, 40), features: [], interactions: [] };
  const obj = extractJsonObject(raw);
  if (!obj) return fallback;
  const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim().slice(0, 20) : fallback.title;
  const summary =
    typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary.trim().slice(0, 60) : fallback.summary;
  const features = Array.isArray(obj.features)
    ? obj.features
        .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
        .map((f) => f.trim().slice(0, 24))
        .slice(0, 6)
    : [];
  const interactions = Array.isArray(obj.interactions)
    ? obj.interactions
        .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
        .map((f) => f.trim().slice(0, 30))
        .slice(0, 5)
    : [];
  return { title, summary, features, interactions };
}

/** Bob 架构蓝图解析：失败返回 null（丢弃蓝图，不阻塞） */
export function parseBlueprint(raw: string): Blueprint | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;
  const toList = <T>(v: unknown, map: (item: Record<string, unknown>) => T | null, max: number): T[] => {
    if (!Array.isArray(v)) return [];
    const out: T[] = [];
    for (const item of v) {
      if (item && typeof item === 'object') {
        const mapped = map(item as Record<string, unknown>);
        if (mapped) out.push(mapped);
      }
    }
    return out.slice(0, max);
  };
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const blueprint: Blueprint = {
    pages: toList(
      obj.pages,
      (r) => (str(r.name) ? { name: str(r.name).slice(0, 30), purpose: str(r.purpose).slice(0, 60) } : null),
      6,
    ),
    dataModel: toList(
      obj.dataModel,
      (r) =>
        str(r.name)
          ? {
              name: str(r.name).slice(0, 30),
              fields: Array.isArray(r.fields)
                ? r.fields.filter((f): f is string => typeof f === 'string').slice(0, 12)
                : [],
            }
          : null,
      6,
    ),
    interactions: toList(
      obj.interactions,
      (r) => (str(r.name) ? { name: str(r.name).slice(0, 30), behavior: str(r.behavior).slice(0, 80) } : null),
      8,
    ),
    techNotes: Array.isArray(obj.techNotes)
      ? obj.techNotes.filter((t): t is string => typeof t === 'string').slice(0, 6)
      : [],
  };
  if (blueprint.pages.length === 0 && blueprint.dataModel.length === 0 && blueprint.interactions.length === 0)
    return null;
  return blueprint;
}

/** 用户编辑计划提交的校验（POST /plan edit） */
export function validatePlanInput(input: unknown): Plan | null {
  if (!input || typeof input !== 'object') return null;
  const obj = input as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 40) : '';
  const summary = typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 200) : '';
  if (!title && !summary) return null;
  const features = Array.isArray(obj.features)
    ? obj.features
        .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
        .map((f) => f.trim().slice(0, 60))
        .slice(0, 10)
    : [];
  const interactions = Array.isArray(obj.interactions)
    ? obj.interactions
        .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
        .map((f) => f.trim().slice(0, 80))
        .slice(0, 10)
    : [];
  return { title: title || summary.slice(0, 20), summary: summary || title, features, interactions };
}

export { fallbackTitle };
