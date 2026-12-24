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

![系统架构](diagrams/05-architecture.svg)

*图：请求从 API 入队，经 worker 调 Orchestrator / Agent / 工具，结果落 Store 并通过事件流返回客户端。*

三条硬边界：**密钥与模型调用只在服务端**；**Store 是唯一事实源（SQLite / Postgres 双驱动平权）**；**生成物只在第二 origin 的 sandbox iframe 里运行**。

## 3. 组件职责

| 组件 | 职责 | 代码位置 |
|---|---|---|
| Contracts | 类型、解析与兜底校验、`AgentPolicy`、`ErrorCode`、黄金集 fixtures | `src/lib/contracts/`、`src/lib/types.ts` |
| Orchestrator | 状态机迁移、Lead 调度、审批、探测握手、重试 / 自愈预算、失败收口 | `src/lib/agents/orchestrator.ts` |
| Agent Registry / Runner | 6 个 `AgentSpec`（trigger / inputs / output / tools / modelRole / policy）；上下文装配、模型调用、runs 落库 | `src/lib/agents/registry.ts`、`src/lib/agents/runs.ts`、`src/lib/llm/prompts.ts` |
| 确定性工具 | `html.validate`（`validateArtifactStatic` 按产物形态分流：多文件工程先构建再校验源码集，单 HTML 走静态 9 项 + 截断）、`runtime.probe`（客户端 / Playwright）、产物抽取与补齐、版本快照 | `src/lib/verify.ts`、`src/lib/artifact.ts`、`src/lib/build.ts`、`src/lib/html.ts`、`src/lib/bridge.ts` |
| 多文件产物层 | project 围栏解析 / 序列化（`<file:路径>` 分节，兼容模型补写的 `</file>` 收尾标记）、esbuild 内存打包为内联单 HTML（裸导入指向服务端 `node_modules`，Vue / Svelte 暂拒）、内置 React 四件套模板；导出时补 `package.json` / vite 配置 / `preview.html` 打成 zip（前端零依赖 store 模式，骨架不落库） | `src/lib/artifact.ts`、`src/lib/build.ts`、`src/lib/templates/react.ts`、`src/lib/project-package.ts`、`src/lib/zip.ts`、`src/app/api/versions/[id]/files` |
| 服务端沙箱验收 | 后端独立执行候选产物（headless Chrome/Edge）：拦截全部外部请求、多视口测量溢出与叠层对齐、抽测点击是否改变 DOM、采集 pageerror/console 与截图指纹；结论写 `versions.verify_json` + `runs(kind='verify')`，无浏览器时降级为 `mock` 静态推断并标「未权威」 | `src/lib/sandbox/*`、`src/lib/layout-check.ts`、ADR-006 |
| 模型路由 / Provider | `fast / coder` 角色路由（默认单模型）+ OpenAI 兼容流式客户端 + 同构 Mock | `src/lib/llm/models.ts`、`src/lib/llm/openai.ts`、`src/lib/llm/mock.ts` |
| Store | 唯一写 SQL 入口（双驱动 + 共享契约测试；迁移 `006_server_verify`） | `src/lib/store/*`、`scripts/migrate.ts` |
| API / 队列 | 参数校验、幂等、授权、限流、积分冻结、入队与 SSE 订阅 / 续传 / 取消 | `src/app/api/**`、`src/lib/jobs/*`、`src/lib/idempotency.ts`、`src/lib/errors.ts` |
| 计费 | 套餐 / token→积分换算 / hold 预估；钱包账本原子记账；Mock PaymentProvider | `src/lib/billing/*` |
| Admin / Debug / Eval | 线上运维台（runs 汇总 + 消费 token 动作 PV/UV 表：5 类动作 × 今日 / 近 7 天 / 累计）；调试工具台（Trace 调试：`traceId = runId` 重建上下文并试跑；模板调试：6 角色上下文预览 / 覆盖 / 试跑）；评测脚本 | `src/app/admin`、`src/components/AdminAnalytics.tsx`、`src/app/debug`、`src/lib/debug/*`、`scripts/eval.mjs` |
| Analytics | 消费 token 动作 PV/UV 埋点（纯服务端）：`recordTokenAction` 在动作被接受时写 `analytics_events`；`getAnalyticsReport` 按动作聚合今日 / 区间 / 累计与跨动作去重合计 | `src/lib/analytics/*`、`src/app/api/admin/analytics`、ADR-005 |
| Frontend Perf Console | Web 性能调试：rAF / 长任务 / Vitals / 资源 / 内存 + 事件总线事故包 + 可见预览 iframe 探针 | `src/lib/perf/*`、`src/components/perf/*` |
| Workspace / 体验层 | 三栏工作台、纯函数视图模型、计划卡、时间线、预览、Probe Executor | `src/lib/view/*`、`src/components/studio/*`、`src/lib/client/*` |

## 4. 一次创建（review 模式）时序

![一次创建（review 模式）主要时序](diagrams/05-review-sequence.svg)

*图：规划与构建两段请求的时序；探测与续传说明见图下注释。*

其他链路：`/messages` → `runEdit`（Editor，复用同一校验 / 探测 / 自愈闭环）；`/heal` → `runManualHeal`；`/retry` → `error` 项目用户显式重试（`decideRetry` 纯函数判定：有已批准计划重放 `runBuild`，否则回到 `runPlanning` / `runReplan`）；`/rollback` 仅切 `current_version_id`；`/publish` 切 `latest / pinned`；`/cancel` 标记取消并 abort 当前 worker，收口走 `finalizeFailure(CANCELLED)`，断流只停订阅不取消。

## 5. Agent Runtime 与工具

| 角色 | 职责（模型决策） | 工具 | 产物 |
|---|---|---|---|
| Mike（Lead） | 分诊复杂度与角色、出 brief、发起审批、汇总 | `project.read` | `TriageResult` + `Brief` |
| Emma（产品） | 把想法收敛为可执行规格 / 计划（可被用户编辑） | `project.read` | `Plan` |
| Bob（架构，按需） | 复杂需求的页面 / 数据 / 交互蓝图 | `project.read` | `Blueprint` |
| Alex（工程） | 流式生成；根据校验 / 探测结果重写或修复 | `project.read` `app.write` `html.validate` `runtime.probe` | `AppArtifact` |
| Healer（修复） | 依据错误与上下文最小修复 | 同上 | `AppArtifact` |
| Editor（迭代） | 按修改要求生成新版本 | 同上 | `AppArtifact` |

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
| `runtime.probe` | 客户端隐藏 iframe（默认）/ Playwright（eval） | none | `probe_request` → bridge 2.5s → `POST /probe`；bridge 除运行时错误外还采集网格 / 叠层 / 控件矩形，由 `layout-check.analyzeLayout` 判布局缺陷（溢出 / 错位 / 控件不可达 = blocker）；服务端等待超时走 `pass-with-warning` |
| `version.snapshot` | 服务端（仅 orchestrator 调用） | state | 写入 `versions`，按结果切换 `current_version_id` |

约束：每次模型调用、工具调用各写 1 条 `runs`（`run_id` 串联一次用户动作下的全部步骤）；超时与取消中断流式；`runs.meta_json` 只存摘要，不存 prompt 全文与密钥；越权工具调用直接返回 `ok:false` 给模型。

## 6. 状态、可靠性与数据

- **状态机与唯一写者**：7 状态 + CAS（匹配 `status + active_run_id`，rowcount=1）+ reaper；`active_run_id` 即 fencing token；状态图与迁移见 [立项文档](04-立项文档.md)。
- **幂等与错误**：`Idempotency-Key` 响应重放；HTTP / SSE 统一错误信封 `{code, message, retryable, traceId}`，run 启动后 `traceId = runId`；完整契约见 [ADR-002](adr/ADR-002-agent-progressive-delivery-contracts.md)。
- **队列与事件流**：长动作经 `jobs` + worker，事件落 `run_events` 并支持 `Last-Event-ID` / `after` 续传；断流≠取消（[ADR-003](adr/ADR-003-infrastructure-hardening.md)）。
- **计费与埋点**：准入冻结 hold，收口按 runs tokens 结算 / 失败取消全额退回（[ADR-004](adr/ADR-004-credits-billing.md)）；5 类消费 token 动作的 PV / UV 纯服务端记录（[ADR-005](adr/ADR-005-analytics.md)）。
- **数据与可观测**：14 张表、迁移与双驱动契约见 [立项文档 §2 数据模型](04-立项文档.md)；`runs` 记录每次调用并供 `/admin`、`/debug`、`eval` 共用；项目详情页顶部「运行链路」弹窗（`GET /api/projects/:id` 的 `traces` = `summarizeProjectTraces(listRuns)`）与项目列表卡片（`GET /api/projects` 的 `latestTraceIds`，Store `getLatestRunId`，进行中回退 `activeRunId`）提供 traceId 复制与 Trace 调试入口；`deleteProject` 级联删除 `runs / jobs / run_events`，账本与 `analytics_events` 按 owner 保留。

## 7. 安全边界

- 密钥只在服务端 env；`runs`、APM、日志不写 prompt 全文与密钥；充值码不落库 / 不回显。
- 生成代码视为不可信：第二 origin iframe + `sandbox`，拿不到宿主 DOM / Cookie；预览只读。
- 写接口校验 owner（跨 owner 404）；`/admin`、`/debug` 需 `ADMIN_TOKEN`；`/probe` 只接受当前 `runId` / `versionId` 的上报。
- 输入长度限制、DB 限流、全站日上限、每日配额与积分余额。

## 8. 演进

演进沿用同一架构，只加角色、工具与节点：Race-lite / Visual Editor / 步骤账本 / 自托管 verify worker 与沙箱自愈联动（v1.1）、Cloud 工具与商业化 Phase 2 / 容器级沙箱驱动（v1.2）、增长专家与多模态（v2.0）。版本路线见 [立项文档 §6](04-立项文档.md)，沙箱边界见 [ADR-006](adr/ADR-006-server-runtime-verification.md)。
