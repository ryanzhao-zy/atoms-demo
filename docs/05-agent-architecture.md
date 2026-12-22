# Nucleus v1.0 · Agent 架构方案

> 上一篇：[04 立项文档](04-立项文档.md) · 下一篇：[06 黄金集与验证](06-golden-test-cases.md) · [文档索引](README.md)

| 项 | 内容 |
|---|---|
| 版本 | v1.0（可信主链路） |
| 日期 | 2026-12-21 |
| 关联 | [ADR-001 设计模式](adr/ADR-001-agent-design-pattern.md) · [ADR-002 契约](adr/ADR-002-agent-progressive-delivery-contracts.md) · [ADR-003 基础设施](adr/ADR-003-infrastructure-hardening.md) · [ADR-004 商业化](adr/ADR-004-credits-billing.md) · [ADR-005 自研埋点](adr/ADR-005-analytics.md) · [立项文档](04-立项文档.md) |

## 1. 设计模式

> **受约束的多 Agent（bounded multi-agent）**：分层多 Agent 团队（Lead 驱动、专家按需上场）；每个 Agent = 角色 + 工具 + 工作区 + 预算，内部跑 `Plan → Act → Observe → Repair`；**模型决定内容与修复，harness 决定流程、校验通过与停止**（重试 ≤1、自愈 ≤1/版本）；团队通过共享项目工作区 + 显式 handoff 协作；外层是 HITL 审批 + 确定性校验 / 运行时探测 / 自愈 + 模型路由 / 配额 / 可观测的治理闭环。

| 层 | 内容 |
|---|---|
| 团队编排 | Mike（Lead）分诊 → 按需组队 → 计划审批 → 汇总；专家互不直接调用，只产出类型化产物 |
| 个体执行 | `mike / emma / bob / alex / editor / healer`；各自 Plan → Act（工具）→ Observe（校验 / 探测 / 错误）→ Repair（模型决定修复，harness 封顶次数） |
| 共享工作区 | `plans`（计划版本）、`versions`（HTML 快照）、`messages`、`runs`（trace）；`project.read` 读取 |
| 治理外循环 | HITL 审批门 · 确定性校验 · 运行时探测 · 自愈（≤1 次/版本）· 模型路由 · 配额 / 积分 · runs + 消费 token 动作 PV/UV 埋点 → `/admin` 运维台 / `/debug` → eval → 调优 |
| 护栏（harness） | 状态机、单飞锁、超时 / 取消、受控重试（≤1）、熔断、配额 / 积分冻结、发布模式 |

## 2. 架构总览

```
Client（Next.js App Router）  Home · Workspace（对话 / 计划卡 / 时间线 / 预览 / Probe Executor）· /admin · /debug · /billing · /p/[slug]
        │ REST + SSE                                                          │ 隐藏 iframe（第二 origin + bridge）→ POST /probe
API 层（Route Handler · Node runtime）  参数校验 → 幂等 / 授权 → 限流 / 配额 / 积分冻结 → CAS 占位 → 入队 job → 订阅事件流
        │
任务队列 + worker（jobs / run_events）  claimJob 原子领取 + 租约 / 心跳 / 取消 → 调 Orchestrator → SSE 帧（id: + data:）落 run_events
        │
Orchestrator（唯一编排层）  7 状态机 + CAS fencing + 预算计数 + 审批挂起 / 恢复 + 探测握手 + 重试 / 自愈封顶
        │
Agent Runtime + Registry + Tools + LLM  受约束角色（mike/emma/bob/alex/editor/healer）· 工具闭集（project.read / app.write / html.validate / runtime.probe / version.snapshot）· OpenAI 兼容 / Mock
        │
Store（SQLite / Postgres 双驱动）  projects / plans / messages / versions / runs / quotas / idempotency_keys + jobs / run_events / rate_limits + wallets / credit_ledger + analytics_events
```

三条硬边界：**密钥与模型调用只在服务端**；**Store 是唯一事实源（SQLite / Postgres 双驱动平权）**；**生成物只在第二 origin 的 sandbox iframe 里运行**。

## 3. 组件职责

| 组件 | 职责 | 代码位置 |
|---|---|---|
| Contracts | 类型、解析与兜底校验、`AgentPolicy`、`ErrorCode`、黄金集 fixtures | `src/lib/contracts/`、`src/lib/types.ts` |
| Orchestrator | 状态机迁移、Lead 调度、审批、探测握手、重试 / 自愈预算、失败收口 | `src/lib/agents/orchestrator.ts` |
| Agent Registry / Runner | 6 个 `AgentSpec`（trigger / inputs / output / tools / modelRole / policy）；上下文装配、模型调用、runs 落库 | `src/lib/agents/registry.ts`、`src/lib/agents/runs.ts`、`src/lib/llm/prompts.ts` |
| 确定性工具 | `html.validate`（静态 9 项 + 截断）、`runtime.probe`（客户端 / Playwright）、产物抽取与补齐、版本快照 | `src/lib/verify.ts`、`src/lib/html.ts`、`src/lib/bridge.ts` |
| 模型路由 / Provider | `fast / coder` 角色路由（默认单模型）+ OpenAI 兼容流式客户端 + 同构 Mock | `src/lib/llm/models.ts`、`src/lib/llm/openai.ts`、`src/lib/llm/mock.ts` |
| Store | 唯一写 SQL 入口（双驱动 + 共享契约测试；迁移 `004_analytics`） | `src/lib/store/*`、`scripts/migrate.ts` |
| API / 队列 | 参数校验、幂等、授权、限流、积分冻结、入队与 SSE 订阅 / 续传 / 取消 | `src/app/api/**`、`src/lib/jobs/*`、`src/lib/idempotency.ts`、`src/lib/errors.ts` |
| 计费 | 套餐 / token→积分换算 / hold 预估；钱包账本原子记账；Mock PaymentProvider | `src/lib/billing/*` |
| Admin / Debug / Eval | 线上运维台（runs 汇总 + 消费 token 动作 PV/UV 表：5 类动作 × 今日 / 近 7 天 / 累计）；调试工具台（Trace 调试：`traceId = runId` 重建上下文并试跑；模板调试：6 角色上下文预览 / 覆盖 / 试跑）；评测脚本 | `src/app/admin`、`src/components/AdminAnalytics.tsx`、`src/app/debug`、`src/lib/debug/*`、`scripts/eval.mjs` |
| Analytics | 消费 token 动作 PV/UV 埋点（纯服务端）：`recordTokenAction` 在动作被接受时写 `analytics_events`；`getAnalyticsReport` 按动作聚合今日 / 区间 / 累计与跨动作去重合计 | `src/lib/analytics/*`、`src/app/api/admin/analytics`、ADR-005 |
| Frontend Perf Console | Web 性能调试：rAF / 长任务 / Vitals / 资源 / 内存 + 事件总线事故包 + 可见预览 iframe 探针 | `src/lib/perf/*`、`src/components/perf/*` |
| Workspace / 体验层 | 三栏工作台、纯函数视图模型、计划卡、时间线、预览、Probe Executor | `src/lib/view/*`、`src/components/studio/*`、`src/lib/client/*` |

## 4. 一次创建（review 模式）时序

1. `POST /api/projects {prompt, mode:'review'}`（可带 `Idempotency-Key`）→ 校验 / 准入 / 积分冻结 → 建项目 `planning`（新 `runId` 写入 `active_run_id`）→ 入队 planning job。
2. worker 调 `runPlanning`：Mike 分诊 → `TriageResult` 校验 / 兜底 → SSE `triage`；Emma 计划（`complex` 时追加 Bob 蓝图）→ `plans(draft)` 入库 → CAS `planning → awaiting_approval` → SSE `plan_draft` + `done(awaiting_approval)`。
3. `POST /api/projects/:id/plan {action:'approve'|'edit'|'replan'}`：CAS 校验 `status + active_run_id`；`replan` 回规划；`approve/edit` → 计划定稿 → `building` → SSE `plan_approved` → 入队 build job。
4. worker 调 `runBuild`：Alex 流式输出（SSE `delta`）→ `html.validate`（SSE `verify(static)`）；有 blocker 且未重试 → 回灌 `VerifyReport` 修复（≤1 次）；通过后写候选版本（`current_version_id` 暂不切换）→ `verifying` → SSE `probe_request {versionId, windowMs: 2500}` + `done(verifying)`。
5. 客户端隐藏 iframe 加载 `/api/versions/:id/raw?bridge=1` → bridge 采集 `runtime-error`（忽略 `ResizeObserver` 噪音）→ `POST /api/projects/:id/probe {versionId, ok, issues}`。
6. 探测 ok → 切 `current_version_id` → `ready` → SSE `verify(probe)` · `version` · `done(ready)`；有运行时错误且该版本未自愈过 → `healing` → Healer（当前 HTML + 错误）→ 新版本 → 校验 → 再探测；heal 版本 / 已有 heal 子版本则熔断，保留旧版本并标注「自检未通过」。
7. 其他链路：`/messages` → `runEdit`（Editor，复用同一校验 / 探测 / 自愈闭环）；`/heal` → `runManualHeal`；`/rollback` 仅切 `current_version_id`；`/publish` 切 `latest / pinned`；`/cancel` 标记取消并 abort 当前 worker，收口走 `finalizeFailure(CANCELLED)`，断流只停订阅不取消。

## 5. Agent Runtime 与工具

| 阶段 | 行为 |
|---|---|
| 输入 | `DelegateCommand` → 按 `AgentSpec.inputs` 取白名单产物（brief / plan / 当前版本 / 上轮错误 / 修改要求） |
| Plan | 提示词定义角色判断框架与输出契约（JSON / HTML 围栏） |
| Act | 按 `modelRole` 选模型流式调用；`delta` 推进可见文本；动作以工具调用语义表达（如 `app.write(html)`），runner 校验白名单后执行并回灌 `ToolResult` |
| 解析校验 | 结构化产物：JSON 解析 + 字段校验 + 兜底；代码产物：`extractHtml` / `normalizeDocument` / `isUsableApp` |
| Observe | 调用白名单工具获得确定性 `VerifyReport` |
| Repair | 观察失败时由模型决定如何重写 / 修复；次数由 harness 计数封顶（`staticRetriesPerVersion ≤ 1`、`healsPerVersion ≤ 1`） |
| 结束 | 产出 `AgentResult` + `usage`（model / tokens / durationMs / ttftMs / costEst）；orchestrator 写 runs 并迁移状态 |

| 工具 | 执行者 | 副作用 | 要点 |
|---|---|---|---|
| `project.read` | 服务端进程内 | none | 从 Store 读白名单产物摘要 |
| `app.write` | 服务端进程内 | artifact | 校验基础格式后保存候选 HTML（不切 current） |
| `html.validate` | 服务端进程内 | none | 纯函数：契约 9 项 + 截断检测 → `VerifyReport` |
| `runtime.probe` | 客户端隐藏 iframe（默认）/ Playwright（eval） | none | `probe_request` → bridge 2.5s → `POST /probe`；服务端等待超时走 `pass-with-warning` |
| `version.snapshot` | 服务端（仅 orchestrator 调用） | state | 写入 `versions`，按结果切换 `current_version_id` |

约束：每次模型调用、工具调用各写 1 条 `runs`（`run_id` 串联一次用户动作下的全部步骤）；超时与取消中断流式；`runs.meta_json` 只存摘要，不存 prompt 全文与密钥；越权工具调用直接返回 `ok:false` 给模型。

## 6. 状态、可靠性与数据

- **状态机**：`planning → awaiting_approval → building → verifying → healing → ready / error`（`racing` 预留 v1.1）；终态无出边，非法转移 409 `STATE_CONFLICT`；非终态超时由 reaper 回收为 `error(INTERRUPTED)`，过期计划 `CONFIRM_EXPIRED`。
- **唯一写者**：所有迁移走 `casUpdateProject`（匹配 `status + active_run_id`，rowcount=1 才生效）；`active_run_id` 即 fencing token，旧 worker 写入落空。
- **幂等与错误**：`Idempotency-Key` + `idempotency_keys UNIQUE(owner, key)` 响应重放；HTTP 与 SSE 统一错误信封 `{code, message, retryable, traceId}`，run 启动后 `traceId = runId`（可进 `/debug?trace=`）。
- **队列与 SSE 续传（ADR-003）**：长动作只经 `jobs` 队列执行（Web 内联 worker 或 `pnpm worker`；`claimJob` 原子领取 + 租约 / 心跳 + 取消标记，at-least-once）；事件落 `run_events`，`GET /api/projects/:id/events` 支持 `Last-Event-ID` / `after` / `run`；断流≠取消，取消只经 `/cancel`；限流落 `rate_limits`；可选 OTLP APM（`traceId = runId`）；缓存仅限不可变版本 HTML（`ETag`/304）；只读副本仅报表 / Gallery。
- **配额与计费（ADR-004）**：每日次数配额 + 积分钱包双准入；准入冻结 hold（规划 8 / fast 32 / 构建 24 / 迭代 16 / 修复 16 / 探测兜底 8），收口按 `runs` 实际 tokens 结算并退差额，失败 / 取消 / 中断 / 熔断 / reaper 全额退回（按 `runId` 幂等）；余额 0 或不足 → 402 `INSUFFICIENT_CREDITS`；种子项目跳过；充值码 = `ADMIN_TOKEN`（不落库）。
- **埋点（ADR-005 · 精简版）**：只统计 5 类消费 token 动作（`planning / build / replan / edit / heal`）的 PV / UV。纯服务端：路由在准入成功后经 `recordTokenAction` best-effort 记录（`POST /projects` → planning，`/plan` approve/edit → build，`/plan` replan → replan，`/messages` → edit，`/heal` → heal），探测失败触发的自动自愈在 `runProbeResult` 开始 healing 时记 heal；未通过准入 / 幂等重放 / 种子项目不计入。无前端 SDK / 公开上报接口 / 页面浏览 / 漏斗 / props；UV 复用匿名 owner cookie；`analytics_events` 仅存 `id / name / owner / day / created_at`，默认保留 180 天由 reaper 清理。
- **数据模型**：14 张表与双驱动约定见 [立项文档 §2 数据模型与库表](04-立项文档.md)；迁移脚本 `scripts/migrate.ts`（expand、只增不删、运行时 `autoSchema: false` 只校验版本，生产不自动建表）；`deleteProject` 应用层级联删除（`runs` / `jobs` / `run_events` 一并删除；积分账本与 `analytics_events` 按 owner 保留）；`versions` 只增不删，回滚 / 发布只切指针。
- **可观测**：`runs` 记录 `run_id / kind / agent / tool / model / prompt_version / tokens / cost_est / duration_ms / ttft_ms / error_code / meta_json`；`/admin` 聚合成功率、P50/P95/P99、TTFT、成本、失败 Top，并展示「Token 消耗动作（PV / UV）」表（5 类动作 × 今日 / 近 7 天 / 累计 + 跨动作去重合计）；`/debug` 支持 Trace 与模板调试；`eval` 产报告。

## 7. 安全边界

- 密钥只在服务端 env；`runs`、APM、日志不写 prompt 全文与密钥；充值码不落库 / 不回显。
- 生成代码视为不可信：第二 origin iframe + `sandbox`，拿不到宿主 DOM / Cookie；预览只读。
- 写接口校验 owner（跨 owner 404）；`/admin`、`/debug` 需 `ADMIN_TOKEN`；`/probe` 只接受当前 `runId` / `versionId` 的上报。
- 输入长度限制、DB 限流、全站日上限、每日配额与积分余额。

## 8. 演进（同一架构，加节点 / 加工具）

| 版本 | 变化 |
|---|---|
| v1.1 | Race-lite：构建分支扇出 N 路 + 评分采纳；Visual Editor：预览 inspector → `element.edit`；步骤账本 / 断点续跑 |
| v1.2 | Cloud 工具（`cloud.data.*` / `cloud.deploy.*`）+ Cloud Lite 数据集合；商业化 Phase 2（Stripe Checkout / Webhook）；worker 池 / Redis 限流 |
| v2.0 | 新增 `iris / sarah / adrian / david` 角色；多模态；Alex 工具升级为真实工作区（文件系统 / 终端 / 构建 / 部署） |
