# Nucleus v1.0 · 可信主链路（Golden Path）

> Atoms 风格 AI 应用生成原型：一句话想法 → Mike 分诊 → Emma/Bob 计划 → **人工确认计划** → Alex 构建 → 确定性校验 + 运行时探测 → 失败自愈 → 预览 / 迭代 / 回滚 → 发布 → 可观测闭环。
>
> 版本目标与契约见 [docs/nucleus-v1.0-立项文档.md](docs/nucleus-v1.0-立项文档.md)、[docs/agent-architecture.md](docs/agent-architecture.md)、[docs/adr/](docs/adr/)。

## v1.0 已实现

- **受约束的多 Agent 团队**：`mike`（分诊/组队）→ `emma`（计划）→ `bob`（复杂需求蓝图）→ `alex`（工程）→ `healer`（修复）、`editor`（迭代）；每个 Agent 内部 `Plan → Act → Observe → Repair`，模型决定写什么/怎么修，harness 决定流程、通过判定与次数上限。
- **计划审批门（Human-in-the-Loop）**：默认 `review`（计划可编辑 / 重新规划 / 批准后构建），支持 `fast` 一步直达；计划版本化（`plans`）。
- **确定性执行**：状态机 `planning → awaiting_approval → building → verifying → healing → ready / error`；CAS + `active_run_id` fencing；产物契约校验（9 项 + 截断检测）失败回灌模型修复 ≤1 次；客户端运行时探测（隐藏 iframe + bridge 2.5s）→ 失败触发 Healer 自愈（每版本 ≤1 次熔断）→ 复验。
- **发布模式**：`latest`（始终最新）/ `pinned`（固定版本）；`/p/[slug]` 公开访问；版本时间线可预览、回滚。
- **服务端可靠性基线**：统一错误信封 `{code, message, retryable, traceId}`；`Idempotency-Key` + 唯一约束 + 响应重放；对象级授权（写接口校验 owner，跨 owner 404）；配额准入 hold → 失败/取消/中断按 runId 返还；reaper 回收非终态超时（`INTERRUPTED`）与过期计划（`CONFIRM_EXPIRED`）；`/api/health/live` + `/api/health/ready`；显式迁移（生产不自动建表）。
- **可观测闭环**：`runs` 记录每次 LLM / 工具调用（agent、tool、model、prompt_version、tokens、cost_est、duration、ttft、error_code）；`/admin` 运行台（`ADMIN_TOKEN`，成功率、P50/P95/P99、TTFT、成本、失败 Top）；`scripts/eval.mjs`（待补）。

## 快速开始

要求：Node ≥ 24、pnpm 9。

```bash
pnpm install
pnpm db:migrate                 # 显式迁移（SQLite ./data/app.db 或 DATABASE_URL 指向的 Postgres）
pnpm dev                        # http://localhost:3000
```

- 不填 `LLM_API_KEY` → 自动 Mock 模式；在 `.env.local` 填入 `LLM_PROVIDER=openai / LLM_BASE_URL / LLM_API_KEY / LLM_MODEL` 后重启即切真实模型（DeepSeek / 百炼 Qwen / 任意 OpenAI 兼容端点；`LLM_MODEL_FAST` 可选，用于 triage/plan）。
- `/admin` 需 `ADMIN_TOKEN`（`.env.local`）；每日生成配额 `DAILY_GENERATION_QUOTA`（默认 20）。

## 关键接口

| 接口 | 说明 |
|---|---|
| `POST /api/projects` `{prompt, mode}` | 规划（SSE：`project / stage / triage / plan_draft / done(awaiting_approval)`；`fast` 直接继续构建到 `probe_request`）；可带 `Idempotency-Key`；配额准入 |
| `POST /api/projects/:id/plan` `{action: approve\|edit\|replan, plan?}` | 审批门；`approve/edit` 继续构建（SSE），`replan` 重新规划 |
| `POST /api/projects/:id/probe` `{versionId, ok, issues[]}` | 运行时探测结果回报：ok → ready；runtime-error → Healer 自愈 → 新 `probe_request` |
| `POST /api/projects/:id/messages` `{content}` | 对话迭代（SSE，新候选版本 → `probe_request`） |
| `POST /api/projects/:id/heal` | 手动修复（每版本 ≤1 次熔断） |
| `POST /api/projects/:id/rollback` `{versionId}` | 回滚当前版本（不删历史） |
| `POST /api/projects/:id/publish` `{mode: latest\|pinned, versionId?}` | 切换发布模式 |
| `GET /api/versions/:id/raw?bridge=1\|0` | 版本 HTML（预览 / 源码 / 下载） |
| `GET /api/admin/runs` | 运行台数据（`x-admin-token`） |
| `GET /api/health/live` · `/api/health/ready` · `/api/health` | 存活 / 就绪 / 兼容别名 |

SSE 事件为封套 `{v:1, ts, type, …}`：`project` `stage` `triage` `plan_draft` `plan_approved` `delta` `verify` `probe_request` `heal` `version` `error` `done`（契约见 ADR-002）。

## 验证

| 检查 | 结果 |
|---|---|
| `pnpm typecheck` / `pnpm build` | ✅ |
| 单元测试 `pnpm test` | ✅ 33 项：契约解析兜底、静态校验规则、SQLite + Postgres（PGlite）仓储契约（plans / runs / quotas / idempotency / CAS / reaper）、orchestrator（审批门 / 校验重试 / 自愈 / 熔断 / 失败返还） |
| HTTP 冒烟 `pnpm smoke` | ✅ 17 项（mock，SQLite；Postgres 后端同样 17 项通过） |
| 浏览器 E2E `pnpm e2e` | ✅ 11 项：计划编辑批准 → 构建 → 客户端探测 → ready → 沙箱/交互 → 刷新持久化 → 注入 bug → 探测 → 自愈 → 回滚 → 发布 pinned → 源码 → `/admin` → 移动端 |
| 真实模型 `pnpm check:live --edit` | ✅ `qwen3.8-flash`：规划 3.2s（分诊 + 计划）；构建 45.0s / 6,417 tokens / 436 行 HTML；迭代 44.0s |

## 目录

```
src/lib/contracts/   策略常量 + 分诊 / 计划 / 蓝图解析与兜底校验
src/lib/agents/      orchestrator（状态机 / 审批 / 探测 / 自愈）、registry、runs（callLLM / 工具 trace）
src/lib/verify.ts    产物契约校验（静态 9 项）
src/lib/reaper.ts    非终态超时 / 待审批过期回收（返还配额）
src/lib/idempotency.ts  Idempotency-Key 准入与重放
src/lib/llm/         models（模型注册表 + 角色路由）、openai、mock、prompts
src/lib/store/       Store 接口 + sqlite / pg 双驱动 + 契约测试
src/app/api/         projects / plan / probe / messages / heal / rollback / publish / admin/runs / health
src/components/      HomeClient、WorkspaceClient（计划审批卡 + 客户端探测）、AdminClient、PublishedView
scripts/             migrate.ts、smoke.mjs、e2e.mjs、live-check.mjs、seed.mjs、fake-openai-server.mjs、pg-test-server.mjs
```

## 已知限制（v1.x / v1.2+ 演进）

- 同步 SSE + 审批门两段请求；断线不续传、无任务队列 / worker 池（v1.2 `jobs`）。
- IP 限流为进程内内存（单实例）；多实例需迁 Redis / DB（v1.4）。
- 无 Credits 账本（v1.0 只做每日生成配额 + runs.cost_est）；无缓存 / 读副本；无外部 APM。
- 匿名 cookie 鉴权（按题设无需注册）；OIDC / 多租户 / 审计在 v1.x+。
- Race Mode、Visual Editor、Cloud Lite、Discover / Remix 等平台能力见立项文档 §8 后续路线。
