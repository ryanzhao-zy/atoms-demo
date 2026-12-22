import type { VerifyIssue, VerifyReport } from './types.ts';
import { extractHtml, isUsableApp, normalizeDocument } from './html.ts';

export interface StaticValidation {
  report: VerifyReport;
  /** 归一化后的 HTML（抽取成功时给出；blocker 时仍可用于回灌模型修复） */
  html: string | null;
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
  return { report: { stage: 'static', ok, issues }, html: normalized };
}

export function issuesToMessage(issues: VerifyIssue[]): string {
  return issues.map((i) => `- [${i.code}] ${i.message}`).join('\n');
}
