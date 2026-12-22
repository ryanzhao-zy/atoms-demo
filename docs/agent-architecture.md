# Nucleus v1.0 · Agent 架构方案

| 项 | 内容 |
|---|---|
| 版本 | v1.0（可信主链路） |
| 日期 | 2026-12-21 |
| 关联 | [ADR-001 设计模式](adr/ADR-001-agent-design-pattern.md) · [ADR-002 契约](adr/ADR-002-agent-progressive-delivery-contracts.md) · [v1.0 立项文档](nucleus-v1.0-立项文档.md) |

## 1. 设计模式

> **受约束的多 Agent（bounded multi-agent）**：分层多 Agent 团队（Lead 驱动、专家按需上场）；每个 Agent = 角色 + 工具 + 工作区 + 预算，内部跑 `Plan → Act → Observe → Repair` 工具循环；**模型决定内容与修复，harness 决定流程、校验通过与停止**（重试 ≤1、自愈 ≤1/版本）；团队通过共享项目工作区 + 显式 handoff 协作；外层是 HITL 审批 + 确定性校验/运行时探测/自愈 + 模型路由/配额/可观测的治理闭环。

| 层 | 内容 |
|---|---|
| 团队编排 | Mike（Lead）分诊 → 按需组队 → 计划审批 → 汇总；专家互不直接调用，只产出类型化产物 |
| 个体执行 | mike / emma / bob / alex / editor / healer；各自 Plan → Act（工具）→ Observe（校验/探测/错误）→ Repair（模型决定修复，harness 封顶次数） |
| 共享工作区 | plans（计划版本）、versions（HTML 快照）、messages、runs（trace）；`project.read` 读取 |
| 治理外循环 | HITL 审批门 · 确定性校验 · 运行时探测 · 自愈（≤1 次/版本）· 模型路由 · 配额 · runs → `/admin` → eval → 调优 |
| 护栏（harness） | 状态机、单飞锁、超时/取消、受控重试（≤1）、熔断、配额、发布模式——不是模式替代，是执行边界 |

## 2. 架构总览

```
┌─ Client（Next.js UI）─────────────────────────────────────────────────────────────────────┐
│ Home（review / fast）· Workspace（对话 / 计划卡 / 时间线 / 预览）· /admin · /p/[slug]          │
│ Probe Executor：隐藏 iframe（第二 origin + bridge）收集 runtime-error → POST /probe           │
└──────────────▲────────────────────────────────────────────┬───────────────────────────────┘
               │ SSE（EventEnvelope v1）                     │ REST（/projects /plan /messages /probe /rollback …）
┌──────────────┴────────────────────────────────────────────▼───────────────────────────────┐
│ API 层（Next.js Route Handlers · Node runtime）                                              │
│ 参数校验 → 幂等 / 授权 → 限流 / 配额 → 取 Orchestrator → 返回 SSE                                            │
└──────────────▲────────────────────────────────────────────────────────────────────────────┘
┌──────────────┴────────────────────────────────────────────────────────────────────────────┐
│ Orchestrator（编排器：状态机 + Lead 调度 + 预算）                                             │
│ · 状态机 planning → awaiting_approval → building → verifying → healing → ready / error       │
│ · 单飞锁（同项目同时 1 个 runId）· 审批挂起/恢复 · 超时/取消 · 重试与自愈计数（AgentPolicy）      │
│ · 唯一写 projects.status / current_version_id 的组件；每次迁移写 runs                           │
└──┬──────────────────┬────────────────────────┬──────────────────────────┬─────────────────┘
   │ Delegate         │ AgentResult            │ ToolCall / ToolResult    │ ModelRequest
┌──▼───────────────┐ ┌─▼─────────────────────┐ ┌─▼────────────────────────┐ ┌─▼─────────────────┐
│ Agent Runtime    │ │ Agent Registry        │ │ Tool Registry            │ │ Model Router/LLM  │
│ runner(loop)     │ │ mike emma bob alex    │ │ project.read             │ │ fast  → …         │
│ 组装上下文/提示词  │ │ editor healer         │ │ app.write                │ │ coder → …         │
│ 调模型 · 解析契约  │ │ AgentSpec：trigger /  │ │ html.validate            │ │ OpenAI 兼容 / Mock│
│ 调工具 · 观察     │ │ inputs / output /     │ │ runtime.probe*           │ │ 流式 + usage +    │
│ 预算计数 · 收敛   │ │ tools / modelRole     │ │ version.snapshot         │ │ 超时/重试映射      │
└──┬───────────────┘ └───────────────────────┘ └──────────┬───────────────┘ └───────────────────┘
   │                                                      │ * probe：默认由 Client Probe Executor 执行；eval/服务端可选 Playwright
┌──▼──────────────────────────────────────────────────────▼─────────────────────────────────┐
│ Store（SQLite / Postgres 双驱动）：projects · plans · messages · versions · runs · quotas     │
│ Preview 沙箱：第二 origin + iframe sandbox + bridge（runtime-error 上报）                     │
│ 可观测：runs（run_id 串联 agent / tool / transition）→ /admin → scripts/eval.mjs → 调优        │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

## 3. 组件职责

| 组件 | 职责 | 代码位置（规划） |
|---|---|---|
| Contracts | 类型、运行时校验器、`AgentPolicy`、`ErrorCode`、fixtures | `src/lib/contracts/` |
| Orchestrator | 状态机迁移、Lead 调度、Delegate / AgentResult、单飞锁、审批挂起/恢复、探测握手、预算计数 | `src/lib/agents/orchestrator.ts` |
| Agent Registry | 6 个 `AgentSpec`（trigger / inputs / output / tools / modelRole / policy） | `src/lib/agents/registry.ts` |
| Agent Runner | 组装上下文与提示词 → 调模型（流式）→ 解析/校验契约 → 调工具 → 观察/修复决策 → 汇总 usage | `src/lib/agents/runner.ts`、`src/lib/agents/prompts/*` |
| Tool Registry | 5 个确定性工具实现 + 白名单校验 + `ToolResult` 信封 | `src/lib/tools/*` |
| Model Router | 角色 → 模型注册表（端点 / 单价 / maxOutput）；OpenAI 兼容流式客户端 + Mock | `src/lib/llm/models.ts`、`src/lib/llm/openai.ts`、`src/lib/llm/mock.ts` |
| Store | 唯一写库入口（SQLite / Postgres 同一接口与契约测试） | `src/lib/store/*` |
| API | 参数校验、限流/配额、调用 Orchestrator、返回 SSE | `src/app/api/**` |
| Workspace / Probe Executor | 计划卡、时间线、预览；隐藏 iframe 探测并回报 `runtime-error` | `src/components/*`、`src/lib/client/probe.ts` |
| Admin / Debug / Eval | 线上运维台（只读 runs）；调试工具台（Trace 调试：按 `traceId = runId` 追踪一次动作的 span 链路 + 重建上下文并带入试跑；模板调试：按角色预览 / 覆盖 system·user 上下文 → 真实试跑 → 解析与契约校验；不写 runs）；评测脚本（Playwright 探测） | `src/app/admin`、`src/app/debug`、`src/lib/debug/*`、`scripts/eval.mjs` |
| Frontend Perf Console | 全局浮窗 Web 性能调试：rAF 帧率 / 长任务 / Vitals / 资源 / 内存 + 事件总线事故包 + 可见预览 iframe 的 postMessage 探针采样（参考 ai3d-lab-demo） | `src/lib/perf/*`、`src/components/perf/*` |

## 4. 一次创建（review 模式）的时序

**请求 1：规划**

1. `POST /api/projects {prompt, mode:'review'}`（可带 `Idempotency-Key`）→ 建项目 `planning`（生成 `runId`，写入 `active_run_id`）→ SSE `project`。
2. Orchestrator `Delegate mike`：模型输出 `TriageResult` → 校验/兜底 → SSE `triage`。
3. `Delegate emma`（`complex` 时再 `bob`）：模型输出 `Plan`（+`Blueprint`）→ 校验/兜底 → `plans(draft, v1)` 入库 → 状态 `awaiting_approval`。
4. SSE `plan_draft` → `done(awaiting_approval)`。请求 1 结束（典型 1–3s）。

**请求 2：批准并构建**

5. `POST /api/projects/:id/plan {action:'approve'|'edit'|'replan'}`（可带 `Idempotency-Key`；CAS 校验 `status + active_run_id`）：`replan` 回到步骤 3；`approve/edit` → `plans(approved|edited)` → 状态 `building` → SSE `plan_approved`。
6. `Delegate alex`：
   - **Act**：模型流式输出 HTML → SSE `delta` → `app.write` 写入候选产物；
   - **Observe**：`html.validate` → SSE `verify(static)`；有 blocker 且重试次数 < 1 → 把 `VerifyReport` 作为观察回灌给 alex，由模型决定是否重写（harness 封顶 1 次）；
   - 通过 → `version.snapshot`（草稿版本，`current_version_id` 暂不切换）→ 状态 `verifying`。
7. **探测握手**：SSE `probe_request {versionId, windowMs: 2500}` → 客户端隐藏 iframe 加载 `/api/versions/:id/raw?bridge=1` → bridge 上报 `runtime-error` → 客户端 `POST /api/projects/:id/probe {versionId, ok, issues[]}`。服务端等待上报；超时（默认 15s）按 `probeOnTimeout: pass-with-warning` 处理（客户端不在线时同样）。
8. 结果分支：
   - `ok` → 切 `current_version_id` → 状态 `ready` → SSE `verify(probe)` → `version` → `done(ready)`；
   - 有 `runtime-error` → 状态 `healing` → `Delegate healer`（错误作为观察回灌；输入：当前 HTML + 错误 + brief，由模型决定修复方案）→ 新候选 → `html.validate` → `version.snapshot`（新版本）→ 再次探测 → 通过则 `ready`；仍失败则保留原版本并标注「自检未通过」（已达熔断上限，不再自愈）。

**其他链路**

- **迭代**：`POST /api/projects/:id/messages {content}` → 状态 `building` → `Delegate editor`（当前版本 HTML + 修改要求）→ 同 6–8 的校验/探测路径 → 新版本 → `ready`。
- **取消 / 断开**：请求 AbortSignal 透传到 LLM fetch；状态回落 `error(CANCELLED)`（已有旧版本则保留旧版本为 current）。
- **回滚**：`POST /api/projects/:id/rollback {versionId}` → 仅改 `current_version_id`，不删历史。

## 5. Agent Runtime（单个 Agent 的一次执行）

| 阶段 | 行为 |
|---|---|
| 输入 | `DelegateCommand` → 按 `AgentSpec.inputs` 调 `project.read` 取白名单产物（brief / plan / 当前版本 / 上轮错误） |
| Plan | 由提示词定义该角色的判断框架与输出契约（JSON Schema / HTML 围栏） |
| Act | `ModelRouter` 以 `modelRole` 选模型流式调用；文本增量发 `delta`；终止得到完整输出。动作以工具调用语义表达（如 `app.write(html)`），runner 校验白名单后执行并回灌 `ToolResult` |
| 解析校验 | 结构化产物：JSON 解析 + 字段校验 + 兜底；代码产物：`extractHtml` / `normalizeDocument` / `isUsableApp` |
| Observe | 调用白名单工具（`html.validate` / `runtime.probe`）获得确定性结果（`VerifyReport`） |
| Repair | 观察失败时由模型决定如何重写/修复；次数由 harness 计数（`staticRetriesPerVersion ≤ 1`、`healsPerVersion ≤ 1`） |
| 结束 | 产出 `AgentResult` + `usage`（model、tokens、durationMs、ttftMs、costEst）；orchestrator 写 runs 并迁移状态 |

约束：每次模型调用、工具调用各写 1 条 `runs`；超时（`llmTimeoutMs`）与取消中断流式；`runs.meta_json` 只存摘要。工具调用流程：模型产出工具意图 → runner 校验白名单 → 执行 → `ToolResult` 回灌作为观察（越权调用直接返回 `ok:false` 给模型）。

## 6. 工具执行（v1.0）

| 工具 | 执行者 | 副作用 | 实现要点 |
|---|---|---|---|
| `project.read` | 服务端进程内 | none | 从 Store 读白名单产物摘要 |
| `app.write` | 服务端进程内 | artifact | 校验基础格式后保存候选 HTML（不切 current） |
| `html.validate` | 服务端进程内 | none | 纯函数：契约 9 项 + 截断检测 → `VerifyReport` |
| `runtime.probe` | **Client Probe Executor**（默认）/ Playwright（eval） | none | `probe_request` → 客户端隐藏 iframe（第二 origin + bridge，2.5s 窗口）→ `POST /probe`；服务端等待超时走 `pass-with-warning` |
| `version.snapshot` | 服务端进程内（仅 orchestrator 调用） | state | 写入 `versions`，按结果切换 `current_version_id` |

## 7. 状态与数据流

- `run_id` 串联一次用户动作（创建 / 批准 / 迭代 / 自愈 / 回滚）下的所有 `runs` 行；
- 状态迁移 → 事件 → 写入的对应关系与 [ADR-002](adr/ADR-002-agent-progressive-delivery-contracts.md) §3.5–3.6 一致；
- 单飞锁：状态迁移用条件更新（`UPDATE … WHERE status = <expected>`，影响行数 = 0 则 `409 STATE_CONFLICT`），保证同项目不会并发两个 run；
- 发布：`/p/[slug]` 按 `publish_mode` 取 `current_version_id` 或 `published_version_id`；预览始终是 current。

### 7.1 服务端可靠性基线

| 主题 | v1.0 落地 | 延后（版本） |
|---|---|---|
| 单一事实源 | `projects / plans / versions / runs / quotas / idempotency_keys` 为唯一事实源；SSE、`/admin`、预览只是投影；读状态回表 | — |
| 唯一写者 & 代际 | 状态迁移 CAS：`UPDATE projects SET status=?, active_run_id=? WHERE id=? AND status=? AND active_run_id=?`，rowcount=1 才生效；`active_run_id` 即 fencing token，旧 worker 的写入落空 | 租约 + 心跳 + worker 池（v1.2） |
| 状态机 & 终态 | 每次用户动作 = 1 个 `runId`，run 终态 `succeeded / failed / cancelled` 无出边；非法转移 409 `STATE_CONFLICT`；重复事件返回当前资源 | — |
| 幂等 | `Idempotency-Key`（客户端生成、重试复用）+ `idempotency_keys` `UNIQUE(owner, key)`：同键同 body 重放首次响应（`Idempotent-Replayed: 1`），同键不同 body → 409 `IDEMPOTENCY_CONFLICT`；覆盖 `POST /projects`、`POST /plan` | 其余写接口按需扩（v1.x） |
| 错误信封 & 失败矩阵 | HTTP 与 SSE 统一 `{ error: { code, message, retryable, traceId } }`，run 启动后 `traceId = runId`（与 runs 同链路，可进 `/debug?trace=`）；400 / 422 / 401·403·404 / 409 / 429（`Retry-After`）/ 500；每行错误对应一条状态转移 + 一个用例 | — |
| 崩溃恢复 | 无队列：reaper（读时惰性 + 可选定时）把超时非终态 CAS 置 `error(INTERRUPTED)`；LLM 超时 / 断流视为结果未知，**不自动重发**，由用户重试（新 run）；配额准入 hold → 失败 / 取消 / 中断按 run 终态 CAS 返还一次。**ADR-003 提前落地**：`jobs` 持久化队列（`claimJob` 原子领取 + `lease_expires_at` 租约 + 心跳续租 + 过期重领 ≤ `maxAttempts`，worker 崩溃可被其他 worker 接管；at-least-once，状态迁移仍由 `active_run_id` CAS 唯一写者） | 步骤账本 / exactly-once / 队列优先级（v1.2） |
| 断线 / 审批 | 审批门拆两段请求；SSE 是投影，刷新回表；`awaiting_approval` 有 `plans.expires_at`（7 天）过期 → `CONFIRM_EXPIRED`。**ADR-003 提前落地**：每个 SSE 事件落 `run_events`（全局递增 id），`GET /api/projects/:id/events` 支持 `Last-Event-ID` / `after` / `run` 回放与跟随（心跳 + 终态收流）；断流只停订阅，取消走 `POST /api/projects/:id/cancel` | `job_resumed` 事件 / 断点步骤续跑（v1.2） |
| 计费 / 配额 | 每日生成配额（`quotas`：准入 hold → 失败/取消/中断 refund，终态 CAS 幂等）+ **ADR-004 Phase 1 商业化**：`wallets` / `credit_ledger` 积分账本，余额 0/不足 → 402 `INSUFFICIENT_CREDITS` 禁止使用 Agent；准入冻结 hold（按动作预估），run 收口按实际 tokens 结算退回差额 / 失败取消中断熔断全额退回（按 `runId` 幂等）；Mock 充值（充值码 = `ADMIN_TOKEN`）；`runs.cost_est` 只记账 | 真实 Stripe Checkout / 订阅周期 / 发票 / 退款 / 订单表 / 每日赠送 credits（Phase 2）；Credits 对账与分层定价 |
| 可观测 trace | `runs` 含 `run_id / kind / agent / tool / model / prompt_version / tokens / cost_est / duration_ms / ttft_ms / error_code / meta_json`；能回答「看到什么、决定了什么、校验为何放行/拒绝、每步执行与重试、失败后谁决定」；不存 prompt 全文与用户原话。**ADR-003 提前落地**：可选外部 APM（`APM_OTLP_ENDPOINT`，OTLP/HTTP JSON；未配置 no-op）导出 `job.execute` / `llm.chat` / `tool.*` spans，`traceId = runId`，fire-and-forget 不阻塞主链路 | 告警 / 批量采集 / OpenTelemetry Collector（v1.4） |
| 配置 / 版本 / 回滚 | prompt 带 `PROMPT_VERSION` 写入 runs；模型路由与阈值走 env；发布 / 回滚按 Vercel deployment 或镜像 tag；trace 记录实际生效版本 | 灰度分桶 / feature flag（v1.4） |
| 迁移纪律 | `scripts/migrate.ts`（`pnpm db:migrate`）+ `schema_migrations`；expand / contract、只增不删；**生产不自动建表 / 改 schema**（启动只校验版本）；先 SQL 后代码 | 迁移脚本多版本化与回滚（v1.4） |
| 安全边界 | 密钥 / 真实端点 / 单价只在执行层，模型只见 `modelRole` 别名；生成代码不可信（第二 origin + sandbox + 工具闭集 + 输出校验）；对象级授权：写接口校验 owner，跨 owner 404；`/admin` 需 token；不打印 prompt 全文与密钥 | OIDC / 多租户 / 审计（v1.x） |
| 健康探针 | `/api/health/live`（进程活，不查依赖）、`/api/health/ready`（DB ping；失败 503）、`/api/health` 兼容别名 → ready | startup probe（v1.4） |
| 容量 / 背压 | 准入：IP 限流 + 全站日上限（**ADR-003**：DB `rate_limits` 固定窗口原子计数，多实例一致；超限 429 `RATE_LIMITED` + `Retry-After`）+ owner 每日配额（落库 `quotas`，耗尽 422 `QUOTA_EXCEEDED` + 剩余额度提示）；LLM 超时 + 重试 / 自愈上限；P50/P95/P99 进线上运维台；worker 通过队列天然背压 | 压测 + 容量模型 + Redis 限流（替换边界 `Store.hitRateLimit`）+ 队列优先级 / worker 池（v1.2 / v1.4） |
| 缓存 / 读副本 | **ADR-003 提前落地**：不可变版本 HTML 进程内 TTL/LRU 缓存 + `ETag`/304（`/api/versions/:id/raw`）；可选 `DATABASE_READ_URL` 只读副本仅用于 `/api/admin/runs` 报表与 Gallery 种子列表（异常回退主库，弱一致可接受）；权威状态 / 授权 / 配额 / 队列 / 事件不进缓存、不走副本 | 分布式缓存 / 更多读视图与副本路由（v1.4） |

> 原则：状态与错误码一律以**事实源 + CAS + 唯一约束**兜底，不靠前端 disabled、不靠提示词；失败必须有 `code + retryable + traceId` 以及确定的状态与补偿。

### 7.2 数据模型与库表设计（v1.0 + ADR-003 基础设施表 + ADR-004 商业化表）

**双驱动**：本地默认 SQLite（`node:sqlite`，`./data/app.db`），线上配 `DATABASE_URL` 切 PostgreSQL（`pg` Pool）；同一 `Store` 接口（[`src/lib/store/types.ts`](../src/lib/store/types.ts)）+ 共享契约测试（SQLite / PGlite 同一套断言）保证行为一致。完整字段、跨驱动类型映射与取舍见 [立项文档 §5 数据模型与库表设计 / 关键取舍](nucleus-v1.0-立项文档.md) 与 [ADR-003](adr/ADR-003-infrastructure-hardening.md) / [ADR-004](adr/ADR-004-credits-billing.md)（当前迁移版本 `003_billing`）。

| 表 | 作用 | 主键 / 约束 | 关键字段 |
|---|---|---|---|
| `schema_migrations` | 迁移版本 | PK `version` | `applied_at`（当前 `003_billing`） |
| `projects` | 项目状态机 + 发布指针 | PK `id`；`slug` UNIQUE；CAS 匹配 `status + active_run_id` | `owner`, `is_seed`, `title`, `initial_prompt`, `status`, `current_version_id`, `active_run_id`（fencing）, `publish_mode`, `published_version_id`, `created_at`, `updated_at` |
| `plans` | 计划版本（审批门） | PK `id`；`UNIQUE(project_id, version)` | `status`（draft / approved / edited / superseded / expired）, `content_json`, `edited_by_user`, `approved_at`, `expires_at` |
| `messages` | 对话 / 事件流水 | PK `id`；INDEX `(project_id, created_at)` | `role`, `kind`, `content`, `version_id` |
| `versions` | HTML 整文件版本树 | PK `id`；`UNIQUE(project_id, number)` | `kind`（initial / edit / heal）, `html`, `summary`, `plan_json`, `model`, tokens, `duration_ms`, `parent_id` |
| `runs` | LLM / 工具 trace（append-only） | PK `id`；INDEX `(project_id, created_at)`、`(run_id)` | `run_id`, `kind`, `agent`, `tool`, `status`, `model`, `prompt_version`, tokens, `cost_est`, `duration_ms`, `ttft_ms`, `error_code`, `meta_json` |
| `quotas` | owner 每日生成配额 | PK `(owner, day)` | `used`, `limit_value`, `updated_at`（UTC `YYYY-MM-DD`） |
| `idempotency_keys` | 幂等键 + 响应重放 | PK `(owner, key)` | `endpoint`, `request_hash`, `resource_id`, `response_status`, `response_body`, `created_at` |
| `jobs`（ADR-003） | 持久化任务队列 | PK `id`；INDEX `(status, available_at, created_at)`、`(project_id, created_at)`、`(run_id)` | `project_id`, `run_id`, `kind`（planning / build / replan / edit / probe / heal）, `payload_json`, `status`, `attempts`, `max_attempts`, `available_at`, `lease_expires_at`, `worker_id`, `cancel_requested`, `last_error` |
| `run_events`（ADR-003） | SSE 事件持久化 / 回放 | PK `id`（全局递增）；INDEX `(project_id, id)`、`(run_id, id)`、`(created_at)` | `project_id`, `run_id`, `type`, `payload`（完整 SSE 事件 JSON）, `created_at` |
| `rate_limits`（ADR-003） | 固定窗口限流桶 | PK `bucket`；INDEX `(reset_at)` | `count`, `reset_at`, `updated_at` |
| `wallets`（ADR-004） | 每 owner 积分钱包 | PK `owner` | `balance`（初始 0）, `updated_at` |
| `credit_ledger`（ADR-004） | 积分流水（recharge / hold / settle / refund） | PK `id`；`UNIQUE(owner, type, ref_id)`；INDEX `(owner, created_at)` | `amount`, `balance_after`, `ref_id`（runId / 充值订单号）, `meta_json` |

- 关联（应用层维护，无 DB 外键）：`projects 1—N plans / messages / versions / runs / jobs / run_events`；`projects.current_version_id` / `published_version_id → versions.id`；`versions.parent_id → versions.id`（edit / heal 版本链）；`wallets 1—N credit_ledger`（owner）；`deleteProject` 手动级联删除项目数据（含 jobs / run_events；积分账本按 owner 维度保留）。
- 通用约定：ID 为应用层 UUID；时间戳统一 epoch ms；枚举 TEXT、TS 类型约束；JSON 字段序列化为文本；`runs.meta_json` 只存摘要不存 prompt 全文与密钥；`versions` 只增不删，回滚 / 发布只切 `projects` 指针。
- 迁移：`scripts/migrate.ts`（`pnpm db:migrate`）+ `schema_migrations`；expand（CREATE IF NOT EXISTS / ADD COLUMN）、只增不删、幂等；运行时 `autoSchema: false` 只校验版本，**生产不自动建表 / 改 schema**；新增查询 / 表必须同时改 SQLite、Postgres、迁移脚本与共享契约测试。`run_events` / `rate_limits` 旧数据由 reaper 惰性清理（`SSE_EVENT_RETENTION_MS` 默认 7 天 / 过期限流桶）。

## 8. 部署拓扑

| 项 | 方案 |
|---|---|
| 实际落地（2026-12-21） | Render Web Service（Blueprint `render.yaml`，Singapore，free）+ Neon Postgres；启动 `scripts/migrate.ts && next start`；`healthCheckPath=/api/health/ready`；`NEXT_PUBLIC_PREVIEW_ORIGIN` 暂空 → 预览同源（隔离弱化）；线上 `llm=mock` 待填自有 Key；免费版 15 分钟休眠。线上地址 `https://nucleus-atoms-demo.onrender.com` |
| 默认（原方案） | Vercel（Next.js Node runtime，生成路由 `maxDuration = 300`，全程 SSE）+ Neon Postgres（pooled 连接串，`PG_POOL_MAX=2`）+ 第二域名（`NEXT_PUBLIC_PREVIEW_ORIGIN`） |
| 备选 | Docker Compose（app + postgres）或单机 SQLite 卷；`NEXT_PUBLIC_PREVIEW_ORIGIN` 作为 build arg |
| 探测 | 生产默认 Client Probe Executor（工作台在线即可）；`scripts/eval.mjs` 使用 Playwright 在真实浏览器探测 |
| worker / APM / 读副本（ADR-003） | 默认 Web 内联 worker（单进程自动消费 `jobs`）；分离部署设 `INLINE_WORKER_DISABLED=1` 并运行 `pnpm worker`（可 `WORKER_CONCURRENCY` 多副本，DB 原子 claim 安全）；外部 APM 配 `APM_OTLP_ENDPOINT`（OTLP/HTTP JSON，未配置 no-op）；只读副本配 `DATABASE_READ_URL`（仅报表 / Gallery 弱一致读） |
| 超时预算 | 审批门把链路拆为「规划」与「构建」两次请求；单请求最坏 = 生成 + 1 次静态重试或 1 次自愈；线上实测 P95 |

## 9. 安全边界

- 密钥只在服务端 env；`runs` 与日志不写 prompt 全文与密钥；
- 生成代码视为不可信：第二 origin iframe + `sandbox`，拿不到宿主 DOM / Cookie；预览只读；
- `/admin` 需 `ADMIN_TOKEN`；`/api/projects/:id/probe` 只接受当前 `runId`/`versionId` 的上报；
- 输入长度、每日配额、IP 限流、全站日上限。

## 10. 演进（同一架构，加节点 / 加工具）

| 版本 | 变化 |
|---|---|
| v1.1 | Race：orchestrator 把 alex 构建分支扇出 N 路并行 + 评分节点 + 采纳；Visual Editor：预览 inspector → `element.edit` → editor 分支 |
| v1.2 | 新增 `cloud.data.*` / `cloud.deploy.*` 工具；长任务改异步 + SSE 订阅（`job_resumed`）——其中 `jobs` + worker + `run_events` 事件流 / SSE 断线续传 / 取消链路已按 [ADR-003](adr/ADR-003-infrastructure-hardening.md) 提前落地，云工具与 `job_resumed` / 步骤账本留后续 |
| v2.0 | 新增 `iris` / `sarah` / `adrian` / `david` 角色；Alex 工具升级为真实工作区（文件系统 / 终端 / 构建 / 部署）；多模态工作区 |
