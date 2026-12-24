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

/**
 * 按错误码给出「怎么修」的具体指引，仅用于回灌给模型的静态重试消息（不面向用户）。
 * 模型常因不知道替代路线而重复犯错（如被拒后仍用 CDN 版 React 输出单 HTML 壳）。
 */
const ISSUE_FIX_HINTS: Record<string, string> = {
  EXTERNAL_SCRIPT:
    '平台禁止任何外部 URL 加载框架：不要用 `<script src="https://unpkg.com|cdnjs…/react…">` 之类的 CDN 引用。需要 React 时必须改走路线 A 多文件工程（```project 围栏）：<file:index.html> 只保留挂载点与 `<script src="/src/main.tsx">`，<file:src/main.tsx> 里 import { createRoot } from "react-dom/client"，组件里 import { useState } from "react"，样式放 <file:src/index.css>；React 运行时由平台 esbuild 内联打包，产物不得含任何 http(s):// 资源引用。',
  EXTERNAL_STYLE:
    '删除外部 <link>，把样式改写进 <style>（单 HTML）或 <file:src/index.css>（多文件工程），图标用内联 SVG / emoji，字体用系统字体栈。',
  TOO_SMALL:
    '当前产物只有空壳、没有实现需求。这次必须输出完整可运行的应用（全部界面、交互逻辑与样式），不要只给骨架或占位，也不要用外部脚本代替实现。',
  INVALID_HTML:
    '必须在单个 ```html 代码块内输出完整文档，或改用 ```project 多文件工程（每文件以单独一行 <file:相对路径> 开头）；不要输出零散片段。',
  INCOMPLETE_DOC:
    '补全文档结构：<!doctype html> → <html lang="zh-CN"> → <head>（charset / viewport / title）→ <style> → <body> → <script>。',
  NO_SCRIPT: '文档必须包含可运行的内联 <script> 实现交互逻辑，不能只有静态标记。',
  BUILD_FAILED:
    '按构建错误修复多文件工程：index.html 的 `<script src>` 入口必须指向工程内文件（如 /src/main.tsx）；相对 import 的路径必须真实存在；裸导入仅限 react / react-dom 等平台已内置依赖；不要引用外部 URL。',
  LAYOUT_MISALIGNED:
    '叠层元素（如棋盘滑块 / 卡片）与底层网格格子边缘对不上：用百分比 translate 位移时，100% 只是元素自身宽度，不包含列间距 gap。改成 translate(calc(col * (100% + var(--gap))), calc(row * (100% + var(--gap))))，或让叠层与背景共用同一套 grid 定位（同一容器、同一 gap / padding）。修完确保任意行列都不偏移。',
  LAYOUT_OVERFLOW:
    '页面横向溢出（出现水平滚动条）：给外层容器加 `max-width:100%`，网格 / flex 子项加 `min-width:0`，固定宽度改成百分比或 `clamp()`，长文本加 `overflow-wrap:anywhere`；390px 窄屏下必须不溢出。',
  CONTROL_OFFSCREEN:
    '有交互控件被定位到文档版面之外（负坐标或超出滚动宽度），用户点不到：把它们放回正常流或容器内，不要用 `position:absolute/left:-9999px` 藏控件（确需隐藏请用 disabled 或删除）。',
};

export function issueFixHints(issues: VerifyIssue[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const issue of issues) {
    if (issue.severity !== 'blocker' || seen.has(issue.code)) continue;
    const hint = ISSUE_FIX_HINTS[issue.code];
    if (!hint) continue;
    seen.add(issue.code);
    lines.push(`- [${issue.code}] ${hint}`);
  }
  return lines.length > 0 ? `\n修复指引：\n${lines.join('\n')}` : '';
}
