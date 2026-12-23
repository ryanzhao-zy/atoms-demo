import type { VerifyIssue, VerifyReport } from './types.ts';
import { extractHtml, isUsableApp, normalizeDocument } from './html.ts';
import { parseProjectText } from './artifact.ts';
import { buildProjectArtifact } from './build.ts';

export interface StaticValidation {
  report: VerifyReport;
  /** 归一化后的 HTML（抽取/构建成功时给出；blocker 时仍可用于回灌模型修复） */
  html: string | null;
  /** 多文件源码（```project 围栏解析成功时给出，普通过程为 null） */
  files: Record<string, string> | null;
}

/** 产物契约校验（确定性，9 项 + 截断检测由 callLLM 的 LLM_TRUNCATED 负责） */
export function validateHtmlStatic(raw: string): StaticValidation {
  const issues: VerifyIssue[] = [];
  const extracted = extractHtml(raw);
  if (!extracted) {
    return {
      report: {
        stage: 'static',
        ok: false,
        issues: [
          {
            code: 'INVALID_HTML',
            severity: 'blocker',
            message: '未找到完整的 HTML 文档（需要输出一个 ```html 代码块）',
          },
        ],
      },
      html: null,
      files: null,
    };
  }
  const normalized = normalizeDocument(extracted);

  if (!isUsableApp(normalized)) {
    issues.push({ code: 'INCOMPLETE_DOC', severity: 'blocker', message: 'HTML 文档不完整（缺少 body / html 结构）' });
  }
  if (/<script[^>]+\bsrc\s*=/i.test(normalized)) {
    issues.push({
      code: 'EXTERNAL_SCRIPT',
      severity: 'blocker',
      message: '包含外部脚本（<script src>），禁止引用外部网络资源',
    });
  }
  if (/<link[^>]+href\s*=\s*["']https?:/i.test(normalized)) {
    issues.push({ code: 'EXTERNAL_STYLE', severity: 'blocker', message: '包含外部样式资源（<link href="http…">）' });
  }
  if (!/<script[\s>]/i.test(normalized)) {
    issues.push({ code: 'NO_SCRIPT', severity: 'blocker', message: '缺少可运行的 <script>' });
  }

  const buttons = (normalized.match(/<button\b/gi) ?? []).length;
  const controls = (normalized.match(/<(input|select|textarea)\b/gi) ?? []).length;
  if (buttons < 2 || controls < 1) {
    issues.push({
      code: 'FEW_CONTROLS',
      severity: 'warning',
      message: `交互控件偏少（button ${buttons}，input/select/textarea ${controls}）`,
    });
  }
  if (/TODO|FIXME|占位/.test(normalized)) {
    issues.push({ code: 'PLACEHOLDER', severity: 'warning', message: '包含 TODO / 占位文案' });
  }

  const size = new TextEncoder().encode(normalized).length;
  if (size < 1536) {
    issues.push({ code: 'TOO_SMALL', severity: 'blocker', message: `产物过小（${size} bytes）` });
  } else if (size > 80 * 1024) {
    issues.push({ code: 'TOO_LARGE', severity: 'warning', message: `产物较大（${Math.round(size / 1024)} KB）` });
  }

  const ok = !issues.some((i) => i.severity === 'blocker');
  return { report: { stage: 'static', ok, issues }, html: normalized, files: null };
}

/**
 * 产物级校验：自动区分产物形态。
 * - ```project 围栏（多文件工程）：先构建为单 HTML，再基于构建产物 + 源码文件集做契约校验；构建失败直接给 blocker
 * - 其余输入：回退到原有单 HTML 静态校验
 */
export async function validateArtifactStatic(raw: string): Promise<StaticValidation> {
  const project = parseProjectText(raw);
  if (!project) return validateHtmlStatic(raw);

  let built: { html: string; js: string };
  try {
    built = await buildProjectArtifact(project);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      report: {
        stage: 'static',
        ok: false,
        issues: [
          {
            code: 'BUILD_FAILED',
            severity: 'blocker',
            message: `构建失败：${message}`,
          },
        ],
      },
      html: null,
      files: project,
    };
  }
  return validateProjectBuilt(built.html, project);
}

/**
 * 多文件工程的契约校验：在**源码文件集**层面做静态检查，规避内联 bundle
 * 中 JS 字符串对 HTML 契约的误判（例如 React 产物里的 `<script src>` 文本）。
 */
export function validateProjectBuilt(html: string, files: Record<string, string>): StaticValidation {
  const issues: VerifyIssue[] = [];
  const allSource = Object.values(files).join('\n');
  const normalized = normalizeDocument(html);

  if (!isUsableApp(normalized)) {
    issues.push({ code: 'INCOMPLETE_DOC', severity: 'blocker', message: 'HTML 文档不完整（缺少 body / html 结构）' });
  }
  if (!/<script[\s>]/i.test(normalized)) {
    issues.push({ code: 'NO_SCRIPT', severity: 'blocker', message: '构建产物缺少可运行的 <script>' });
  }
  // 剥掉内联 bundle 的 script 块后再查残余 <script src>，避免 bundle 内部字符串误判
  const skeleton = normalized.replace(/<script\b[\s\S]*?<\/script>/gi, '');
  if (/<script\b[^>]*\bsrc\s*=\s*["']/i.test(skeleton)) {
    issues.push({ code: 'BUILD_FAILED', severity: 'blocker', message: '构建产物仍含 <script src>，入口脚本替换失败' });
  }
  if (/(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(allSource)) {
    issues.push({
      code: 'EXTERNAL_SCRIPT',
      severity: 'blocker',
      message: '源码包含外部脚本 / 资源引用（http(s):// 或协议相对 //…）',
    });
  }
  if (/TODO|FIXME|占位/.test(allSource)) {
    issues.push({ code: 'PLACEHOLDER', severity: 'warning', message: '包含 TODO / 占位文案' });
  }

  const buttons = (allSource.match(/<button\b/gi) ?? []).length;
  const controls = (allSource.match(/<(input|select|textarea)\b/gi) ?? []).length;
  if (buttons < 2 || controls < 1) {
    issues.push({
      code: 'FEW_CONTROLS',
      severity: 'warning',
      message: `交互控件偏少（button ${buttons}，input/select/textarea ${controls}）`,
    });
  }

  const size = new TextEncoder().encode(normalized).length;
  // 多文件工程最小规模阈值按源码级标注，远低于内联单 HTML 场景
  if (size < 800) {
    issues.push({ code: 'TOO_SMALL', severity: 'blocker', message: `产物过小（${size} bytes）` });
  } else if (size > 2 * 1024 * 1024) {
    issues.push({ code: 'TOO_LARGE', severity: 'warning', message: `产物较大（${Math.round(size / 1024)} KB）` });
  }

  const ok = !issues.some((i) => i.severity === 'blocker');
  return { report: { stage: 'static', ok, issues }, html: normalized, files };
}

/** 截断构建/错误信息，避免回灌给模型的内容过长 */
export function truncateBuildMessage(message: string, limit = 2000): string {
  return message.length > limit ? `${message.slice(0, limit)}…` : message;
}

export function issuesToMessage(issues: VerifyIssue[]): string {
  return issues.map((i) => `- [${i.code}] ${i.message}`).join('\n');
}
