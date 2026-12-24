/**
 * 体验文案：错误码 → 人话（原因 + 下一步）。纯函数，Node 可测。
 * 约定：服务端原始 message 在未知错误码时作为兜底展示；已知错误码统一给用户向解释。
 */
export interface ErrorCopy {
  title: string;
  hint: string;
}

const ERROR_COPY: Record<string, ErrorCopy> = {
  LLM_TRUNCATED: {
    title: '这次没写完',
    hint: '模型的输出被截断了。点「重试」再来一次，或者把需求描述得更聚焦一些。',
  },
  LLM_BAD_OUTPUT: {
    title: '输出格式不对',
    hint: '模型这次没有按约定格式产出代码。点「重试」再来一次，或返回首页重新发起。',
  },
  LLM_TIMEOUT: {
    title: '模型响应超时',
    hint: '结果未知，可以点「重试」重新发起；已生成的历史版本仍然保留。',
  },
  LLM_AUTH: {
    title: '模型凭据不可用',
    hint: '请检查服务端的 LLM_API_KEY 配置；当前页面可以继续使用 Mock 模式。',
  },
  LLM_RATE_LIMIT: {
    title: '模型有点忙',
    hint: '上游限流了，稍等几秒再点「重试」。',
  },
  VALIDATION_FAILED: {
    title: '产物没有通过校验',
    hint: '已自动尝试修复一次仍不合格。可用「重试构建」再试一次，或调整需求后重新规划。',
  },
  RETRY_EXHAUSTED: {
    title: '重试次数用完了',
    hint: '这次生成没有通过契约校验，积分与配额已退回。点「重试构建」再来一次，或换个更具体的描述。',
  },
  PROBE_RUNTIME_ERROR: {
    title: '应用跑起来有报错',
    hint: '运行时自检发现了错误，可以重新发起生成。',
  },
  HEAL_BUDGET_EXHAUSTED: {
    title: '自检未通过',
    hint: '每个版本最多自动修复 1 次。已保留可用的上一版本，你可以回滚或继续描述修改。',
  },
  VERIFY_REQUIRED: {
    title: '后端沙箱未验收',
    hint: '严格模式下要先由后端沙箱真跑一遍（设 SANDBOX_DRIVER=playwright 重新生成），或关闭 SANDBOX_STRICT 用前端自检发布。',
  },
  PROBE_TIMEOUT: {
    title: '自检超时',
    hint: '已按通过处理并记录；可以刷新预览再看一眼。',
  },
  CONFIRM_EXPIRED: {
    title: '计划已过期',
    hint: '计划等待确认的时间太久，点「重新规划」生成一份新的吧。',
  },
  QUOTA_EXCEEDED: {
    title: '今日生成额度用完了',
    hint: '明天再来，或先逛逛示例项目。',
  },
  INSUFFICIENT_CREDITS: {
    title: '积分不足',
    hint: '当前余额不足以启动本次生成。请到「充值」页输入充值码充值后再试。',
  },
  RATE_LIMITED: {
    title: '操作太频繁了',
    hint: '稍等一会儿再试，你的项目不会被影响。',
  },
  STATE_CONFLICT: {
    title: '任务状态已经变化',
    hint: '可能是另一个操作先完成了。页面会刷新到最新状态，再试一次即可。',
  },
  INTERRUPTED: {
    title: '任务被中断了',
    hint: '可能是等待超时或服务重启。已保留旧版本，重新发起一次即可。',
  },
  CANCELLED: {
    title: '已取消本次生成',
    hint: '已生成的历史版本仍然保留，可以随时继续迭代。',
  },
  // 静态校验 / 兜底
  INVALID_ARGUMENT: {
    title: '请求参数不对',
    hint: '检查一下输入内容（例如需求至少 2 个字、计划标题不能为空）再试。',
  },
  INTERNAL: {
    title: '出了点小状况',
    hint: '可以再试一次；如果持续出现，请带上 traceId 反馈。',
  },
};

export function errorCopy(code: string | null | undefined, fallbackMessage?: string | null): ErrorCopy {
  if (code && Object.prototype.hasOwnProperty.call(ERROR_COPY, code)) {
    return ERROR_COPY[code] as ErrorCopy;
  }
  const raw = (fallbackMessage ?? '').trim();
  return {
    title: '出了点小状况',
    hint: raw || '可以再试一次，或返回首页重新发起。',
  };
}

/** 组装单行错误文案：已知错误码 → 「标题：建议」；未知 → 原始 message 兜底 */
export function formatRunError(code: string | null | undefined, message?: string | null): string {
  if (code && Object.prototype.hasOwnProperty.call(ERROR_COPY, code)) {
    const copy = ERROR_COPY[code] as ErrorCopy;
    return `${copy.title}：${copy.hint}`;
  }
  const raw = (message ?? '').trim();
  return raw || '出了点小状况，可以再试一次。';
}
