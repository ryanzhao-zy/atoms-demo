# Nucleus v1.0 · 可信主链路（Golden Path）版本立项文档

| 项 | 内容 |
|---|---|
| 版本 | **v1.0 /「Golden Path」** · 公开体验版（Open Preview）· 专业 Demo 原型 |
| 日期 | 2026-12-21 |
| 负责人 | 赵阳（产品 · 全栈 · 架构 · 交付）· AI 结对：Claude Code |
| 代码仓库 | `github.com/ryanzhao-zy/atoms-demo` |
| 依据 | [atoms-product-research.md](atoms-product-research.md)（Atoms 产品调研）· [agent-architecture.md](agent-architecture.md)（Agent 架构方案）· [ADR-001](adr/ADR-001-agent-design-pattern.md)（设计模式）· [ADR-002](adr/ADR-002-agent-progressive-delivery-contracts.md)（契约与渐进交付）· [ADR-003](adr/ADR-003-infrastructure-hardening.md)（基础设施硬化）· [ADR-004](adr/ADR-004-credits-billing.md)（商业化 Phase 1） |

---

## 速览 · 给评审的一页

**一句话**：Nucleus 是一个 Atoms 风格的 AI 应用生成原型；v1.0「Golden Path」——模型负责决策，工程负责确定性执行，观测负责上线后的迭代；渐进式交付基石，锁定不变契约，后续版本可基于此基础迭代。

**与 Atoms 的关系**：不是功能平替，而是对「AI 应用生成的可信交付链路」做的一次**垂直切片**——保留能证明「每一步可解释、可恢复、可度量」的最小闭环，主动放弃功能广度。每项取舍（备选 / 代价 / 验证证据 / 升级触发）见 §5「关键取舍」。

| 要点 | 内容 |
|---|---|
| 为什么做 | Atoms 的 0→1 分三段：可信主链路 → 平台能力 → 商业化与增长。v1.0 只做第一段：让每一步可解释、可恢复、可度量。 |
| 怎么做 | 受约束的多 Agent（Mike 分诊 / Emma 规划 / Bob 蓝图 / Alex 构建 / Healer 修复 / editor 迭代）+ 自研轻量 Orchestrator + 5 个确定性工具 + 单文件 HTML + 同步 SSE + 双驱动存储 + 客户端隐藏 iframe 探测（架构图见 §0，主链路时序见 §5）。 |
| 本期交付 | G1 主链路（含审批门与 latest / pinned 发布）· G2 角色化编排与结构化契约 · G3 契约校验、运行时探测、自愈熔断、护栏与 API 硬化 · G4 runs → `/admin` → eval → 调优反哺。 |
| 怎么验证 | 红线 / 目标 DoD / 加分项分层（§7）；SLO 可量化（§2）；eval before / after 记录（§8）。 |
| 个人贡献边界 | 见下方。 |

### 五维映射（对岗位要求的自证路径）

| 维度 | 本项目对应 | 文档位置 | 可验证证据 |
|---|---|---|---|
| 产品体验 | 角色化 AI 团队分工、可编辑计划卡与审批门、流式构建、隔离预览、发布 latest / pinned、`/admin` 线上运维台 | 本期补充（产品体验专节） | 待补：E2E 截图、2 分钟演示录屏 |
| 前后端实现（前端架构） | 三栏工作台与版本时间线、SSE 消费状态机、第二 origin 预览沙箱、bridge 探测握手 | 本期补充（前端架构专节） | 待补：E2E 用例、组件与状态边界说明 |
| 后端实现 | 7 状态机 + CAS fencing、幂等键 + 响应重放、统一错误信封、配额 hold / 返还、产物契约校验、探测 → 自愈闭环 | §2 G2–G3、§5（状态机 / 数据模型 / 兜底矩阵）、§7 | 单测与契约测试、smoke、E2E（SQLite + Postgres）、runs 记录 |
| 系统架构 | 受约束多 Agent + 自研 Orchestrator；模型注册表与阶段路由；契约冻结（只加不改）；选型候选与换框架触发条件 | §0 系统架构图、§1、§2、§5（含主链路时序图）、ADR-001、ADR-002、[agent-architecture.md](agent-architecture.md) | ADR、契约测试、选型表 |
| 云端部署 | Vercel + Neon（**实际落地：Render + Neon**，见 §5）；第二域名作预览 origin；`/api/health/live` 与 `/api/health/ready` 探针；显式 migration；Docker Compose 备选；外部依赖降级 | §5「云端部署与运维」、§6 | 线上 `https://nucleus-atoms-demo.onrender.com/api/health/ready`（`db=postgres`）、迁移记录、上线检查清单 |
| 上线后的性能迭代 | runs 埋点 → `/admin` 线上运维台 → eval（10 条固定 prompts）→ 至少 1 轮 before / after 调优 | §2 G4、§8「性能迭代记录」 | eval 报告、线上运维台截图、调优记录表 |

### 证据链接

| 材料 | 位置 | 状态 |
|---|---|---|
| 代码仓库 | `https://github.com/ryanzhao-zy/atoms-demo` | 〔已交付〕持续提交 |
| 在线 Demo | `https://nucleus-atoms-demo.onrender.com`（Render 免费版 · Singapore · Neon Postgres；当前 `llm=mock`，15 分钟无访问休眠） | 〔已交付〕 |
| 产品 / 竞品调研 | [atoms-product-research.md](atoms-product-research.md) · [atoms-competitive-research.md](atoms-competitive-research.md) | 〔已交付〕 |
| 架构与 ADR | [agent-architecture.md](agent-architecture.md) · [ADR-001](adr/ADR-001-agent-design-pattern.md) · [ADR-002](adr/ADR-002-agent-progressive-delivery-contracts.md) | 〔已交付〕 |
| 线上运维台 `/admin` | `/admin`（`ADMIN_TOKEN` 保护） | 〔本期目标〕M3 |
| 评测报告 | `docs/eval/`（首轮 + 第 1 轮对比） | 〔本期目标〕M3 |
| 演示录屏（2 分钟） | 随发布说明提交 | 〔本期目标〕M4 |

> 相对链接均指仓库 `docs/` 目录；单独分发（PDF / 笔试文档副本）时请改用 GitHub 绝对链接。

### 个人贡献边界

- **本人负责**：需求拆解与范围取舍；技术选型与关键取舍（§1、§5）；架构与契约设计（状态机 / 工具 / 事件 / 存储 / 观测）；SLO、验收标准与风险判断（§2、§7、§10）。
- **AI 结对（Claude Code）**：按冻结契约生成代码、测试与文档初稿。
- **验证方式**：逐条 review 与修改；以 typecheck / test / build、smoke、E2E（SQLite + Postgres）、live-check、eval 与线上实测作为合入与发布依据。

---

## 0. 摘要 〔本期目标〕

Atoms 的 0→1 是三段路：**可信主链路 → 平台能力（Race / Visual Editor / Cloud / 计费 / 社区）→ 商业化与增长**。本期 v1.0 只做第一阶段。

> **交付一个专业、稳定、可演示的 AI 应用生成原型：主链路稳定跑通，Agent 具备可交付性——模型决策 + 确定性执行 + 可观测闭环。**

**Agent 设计模式（受约束的多 Agent · bounded multi-agent）**：分层多 Agent 团队（Mike 领队、专家按需上场）；每个 Agent 内部跑 `Plan → Act → Observe → Repair` 工具循环——**模型决定写什么、怎么修，harness 决定流程、校验是否通过与何时停止**（重试 ≤1、自愈 ≤1/版本）；团队通过共享项目工作区 + 显式 handoff 协作；外层是 HITL 审批 + 确定性校验 / 运行时探测 / 自愈 + 模型路由与可观测的治理闭环。组件、时序与部署见 [agent-architecture.md](agent-architecture.md)。

| 要素 | v1.0 含义 |
|---|---|
| **模型决策** | LLM 负责判断：分诊（要哪些角色）、规划（做成什么样）、构建（怎么写）、修复（错了怎么改）；工程只约束输出契约与兜底 |
| **确定性执行** | 状态机、产物契约校验、运行时探测、超时取消、受控重试、自愈熔断、版本快照、发布模式——同样输入必有可解释、可恢复的结果 |
| **可观测闭环** | 每次模型调用与校验步骤留痕（runs）→ 线上运维台 → 评测集回归 → 数据结论反哺路由 / 提示词 / 开关 |

现有工程基础（〔已交付〕）：单文件 HTML 生成、第二 origin 预览沙箱、对话迭代、版本回滚、自愈与发布、SQLite / Postgres 双驱动。v1.0 要补的是「可信」（〔本期目标〕）：**团队化决策、生成后校验与自愈、运行观测与评测、交付闭环**。

**本期边界（〔后续〕）**：Race Mode、Visual Editor、Cloud 托管数据、Credits 账本、Discover/Remix 等平台能力**不在默认路径**，列为 P1 可选实验与 v1.x 范围（§9）。

### 系统架构图（v1.0）

```mermaid
flowchart TB
  subgraph Client["客户端 · Next.js App Router（React 19）"]
    Home["Home 首页<br/>创建 · review / fast"]
    Workspace["Workspace 工作台<br/>对话 · 计划审批卡 · 版本时间线 · 预览"]
    Probe["Probe Executor<br/>隐藏 iframe · 第二 origin + bridge · 2.5s"]
    Published["发布页 /p/slug"]
    Console["运维台 /admin · 调试工具台 /debug"]
  end

  subgraph API["API 层 · Route Handlers（Node runtime）<br/>参数校验 · 幂等 / 授权 · 限流 / 配额 · SSE"]
    ProjectsAPI["/api/projects<br/>创建 → 规划"]
    PlanAPI["/api/projects/:id/plan<br/>approve / edit / replan"]
    ProbeAPI["/api/projects/:id/probe<br/>探测结果回报"]
    OpsAPI["/api/projects/:id/messages · heal · rollback · publish"]
    RawAPI["/api/versions/:id/raw<br/>bridge=1 / 0"]
    AdminAPI["/api/admin/runs · /api/debug/*<br/>/api/health/live · ready"]
    Reliability["幂等键 · 限流 · 配额 · reaper<br/>idempotency.ts / rate-limit.ts / reaper.ts"]
  end

  subgraph Core["编排层 · 唯一编排器 + 受约束多 Agent"]
    Orchestrator["Orchestrator<br/>7 状态机 · CAS + active_run_id fencing<br/>runPlanning / runBuild / runReplan / runEdit<br/>runProbeResult / runManualHeal / finalizeFailure"]
    Registry["Agent 注册表 + 工具白名单<br/>Mike · Emma · Bob · Alex · Editor · Healer"]
    Verify["确定性校验 html.validate<br/>9 项契约 + 截断检测<br/>重试 ≤1 · 自愈 ≤1 / 版本"]
  end

  subgraph LLM["模型层"]
    Router["模型注册表 + 阶段路由<br/>fast：triage / plan / blueprint<br/>coder：build / edit / heal"]
    Provider["OpenAI 兼容 Provider / Mock Provider<br/>流式输出 · usage · 超时 · 不自动重发"]
  end

  subgraph Store["存储层 · Store 统一异步接口（双驱动平权）"]
    Schema["projects · plans · messages · versions<br/>runs · quotas · idempotency_keys"]
    SQLite[("SQLite · node:sqlite")]
    Postgres[("PostgreSQL · pg Pool")]
  end

  subgraph Runtime["运行环境与外部"]
    PreviewOrigin["第二 origin 预览沙箱<br/>sandbox iframe · 原生 localStorage"]
    Eval["scripts/eval.mjs<br/>10 条固定 prompts + Playwright 探测"]
  end

  Home --> ProjectsAPI
  Home --> Workspace
  Workspace --> PlanAPI
  Workspace --> ProbeAPI
  Workspace --> OpsAPI
  Probe --> ProbeAPI
  Console --> AdminAPI

  ProjectsAPI --> Reliability
  PlanAPI --> Reliability
  Reliability --> Schema

  ProjectsAPI --> Orchestrator
  PlanAPI --> Orchestrator
  ProbeAPI --> Orchestrator
  OpsAPI --> Orchestrator

  Orchestrator --> Registry
  Orchestrator --> Router
  Router --> Provider
  Orchestrator --> Verify
  Orchestrator -->|读写状态 / 版本 / runs| Schema
  AdminAPI --> Schema

  Schema --- SQLite
  Schema --- Postgres

  Workspace -->|iframe src| PreviewOrigin
  Published -->|iframe src| PreviewOrigin
  Probe -->|隐藏 iframe bridge=1| PreviewOrigin
  PreviewOrigin -->|GET raw| RawAPI
  Eval -->|POST probe| ProbeAPI

  Orchestrator -.->|SSE 事件流 v1| Workspace
  Orchestrator -.->|SSE 事件流 v1| Home
```

> 图 1：v1.0 分层架构。实线为调用 / 请求方向，虚线为 SSE 事件投影；三条边界要在评审时盯住——**密钥与模型调用只在服务端**、**Store 是唯一事实源（SQLite / Postgres 双驱动平权）**、**生成物只在第二 origin 的 sandbox iframe 里运行**。组件与契约细节见 [agent-architecture.md](agent-architecture.md) 与 [ADR-002](adr/ADR-002-agent-progressive-delivery-contracts.md)。

---

## 1. 技术方案选项（当前选型）〔本期目标〕

| 维度 | 候选选项 | 当前选型与理由 |
|---|---|---|
| Agent 设计模式 | A 单 Agent ReAct；B 确定性 Workflow；C **分层多 Agent 团队 + 每 Agent 有界工具循环**；D 自由多 Agent 群聊 / Swarm；E Race best-of-N | **C（受约束的多 Agent）**：节点内是模型决策（分诊 / 计划 / 构建 / 修复），编排是状态机；B 应付不了开放目标；A / D / E 超出本期成本与时延预算（E 留 v1.1 预留） |
| 编排落地 | 自研轻量 Orchestrator；开源编排框架（LangGraph.js / Mastra 等）；持久化工作流平台（Inngest / Trigger.dev / Temporal） | **自研（v1.0）**：轻量 Orchestrator（状态机 + 注册表 + runner + 工具分发）；不引依赖、不拆状态、SSE 契约与 Store 直连。框架的图编排 / checkpoint / interrupt 需要额外学习与适配层（映射到 plans / versions / runs 与 SSE v2），本期性价比低。**换框架的触发条件**：出现多步动态工具循环 / 跨请求断点续跑 / 超 300s 长任务 → v1.2 评估 LangGraph.js（图 + interrupt）或 Inngest / Trigger.dev（持久化步骤 + 人工信号） |
| 工具执行 | 进程内确定性工具（5 个）；服务端代码沙箱（WebContainers / E2B）；模型自由 tool-calling | **进程内确定性工具**：产物为单文件 HTML，无需真实沙箱；动作以工具调用语义表达（如 `app.write(html)`），runner 执行并回灌 `ToolResult`；修复决策归模型，工具白名单与步数归 harness |
| 运行时探测 | 客户端隐藏 iframe + bridge（默认）；服务端 Playwright；不探测 | **客户端探测**：Serverless 无 Chromium、零额外依赖；`probe_request` → 隐藏 iframe 2.5s → `POST /probe`；超时 `pass-with-warning`；eval 用 Playwright |
| 生成物形态 | 单文件 HTML；多文件 React/Vite + 沙箱构建；生成后端 + DB | **单文件 HTML**：可运行率高、可回滚、可 iframe 预览；多文件工程与后端生成放 v2.0 |
| 编排执行模型 | 同步 SSE（一次请求内完成）；任务队列 + worker + SSE 订阅 | **同步 SSE** + 审批门拆两段请求（规划 / 构建），落在 300s 内；队列与断线续传留 v1.2（`jobs` 契约预留） |
| 状态与存储 | A 全 PostgreSQL；B 全 SQLite；C 双驱动 `Store`（本地 SQLite / 线上 Postgres） | **C 双驱动**：本地默认 SQLite（`node:sqlite`，零依赖、可离线、开箱即跑），线上 `DATABASE_URL` 切 PostgreSQL（`pg` Pool，Neon）；同一 `Store` 接口 + 共享契约测试（SQLite 与 PGlite 真实 PG 引擎跑同一份断言）保证两端行为一致；代价是每条查询 / 迁移双实现 + 契约同步，换本地零配置与线上可扩展；新增 `plans` / `runs` / `quotas` |
| 模型接入 | 单模型直连；OpenAI 兼容 + 模型注册表 + 阶段路由 + Mock | **注册表 + 阶段路由（默认单模型）**：fast / coder 角色可由 env 指向不同模型（均走 OpenAI 兼容端点）；未配置 `LLM_MODEL_FAST` 时 fast 回退 `LLM_MODEL`，全部阶段单模型 `qwen3.8-flash`；显式配置后启用快慢分流；Mock 回退（无 Key 可跑全流程） |
| 预览隔离 | 第二 origin + iframe sandbox；srcdoc + storage shim；同源 iframe | **第二 origin**：生成应用可用原生 localStorage，且拿不到宿主 DOM / Cookie（本地 localhost↔127.0.0.1，线上 `NEXT_PUBLIC_PREVIEW_ORIGIN`） |
| 部署 | Vercel + Neon；Docker Compose；单机 SQLite 卷 | **默认 Vercel + Neon**（第二域名做预览 origin）；备选 Docker Compose / 单机卷。拓扑、环境变量与发布顺序见 §5「云端部署与运维」 |
| 服务端可靠性基线 | 基础版（v1.0 可落地）：错误信封 + 幂等键 + CAS fencing + reaper + 授权矩阵 + 显式迁移 + 探针；完整版：队列 / 租约心跳 / Redis 限流 / 账本对账 / 灰度 / APM | **基础版（v1.0）**：选不改架构即可落地的确定性机制（单一事实源、CAS + fencing 唯一写者、幂等键、统一错误信封、reaper、显式迁移、对象级授权、探针）；其余列 v1.2–v1.4 |
| 演进方式 | 每版改协议；v1 契约冻结 + 只加不改 | **契约冻结**：Agent / Tool / Artifact / 事件 / 状态 / 存储 / 追踪一次锁定，后续只加注册表条目、工具与测试（详见 ADR-002） |

**当前选型一句话**：受约束的多 Agent（4 个核心角色 + 2 个条件/变体角色）+ 自研轻量 Orchestrator + 5 个确定性工具 + 单文件 HTML + 同步 SSE + 双驱动存储 + 客户端探测。

---

## 2. 版本目标 〔本期目标〕

### G1 · 主链路稳定跑通（Golden Path）

输入想法 → Mike 分诊 → 计划（Emma + Bob，可编辑）→ 人工批准（或 fast 自动）→ Alex 构建 → 确定性校验 + 运行时探测 → 失败自愈（≤1 次）→ 预览 → 迭代 / 回滚 → 发布（latest / pinned）→ 观测。

每一步有明确状态、可恢复、可解释；`review` 与 `fast` 两种创建模式。

### G2 · 模型决策：角色化编排 + 结构化契约

- **Mike 分诊**：复杂度判定 + 按需激活角色（2–4 个）+ 理由；
- **Emma 规格 + Bob 架构蓝图**（复杂需求）：结构化 JSON，渲染为可编辑计划卡；
- **计划审批门**：默认停在计划等用户确认（编辑 / 重新规划 / 批准）；`fast` 模式一键直达；
- **阶段模型路由（可选，默认关闭）**：模型注册表（id / 端点 / 单价 / 角色 / 最大输出）；默认全部阶段用 `LLM_MODEL`（单模型），配置 `LLM_MODEL_FAST`（或 `LLM_MODEL_PLANNER_MODEL`）后 triage·plan → fast，build·edit·heal → coder；
- **决策留痕**：每次模型决策写 `runs`（角色、模型、tokens、耗时、TTFT）。

### G3 · 确定性执行：契约、护栏、可恢复

- **状态机与唯一写者**：`planning → awaiting_approval → building → verifying → healing → ready / error`，出口收敛；每次用户动作分配 `runId`（fencing token，与 `runs` 表的关系见 §5「数据模型与库表设计」），迁移 CAS 匹配 `status + active_run_id`（rowcount=1 才生效），run 终态无出边，非法转移 409；非终态超 10 分钟由 reaper 置 `error(INTERRUPTED)`；
- **产物契约校验**：9 项确定性检查 + `finish_reason=length` 截断检测；不通过时把 `VerifyReport` 回灌给模型，由模型决定修复方案（重试 ≤1 次由 harness 封顶）；
- **运行时探测 + 自愈**：构建完成后 SSE `probe_request` → 客户端隐藏 iframe（第二 origin + bridge）探测 2.5s → `POST /api/projects/:id/probe`；有错 → 把错误回灌给 Healer，由模型决定修复（每版本 ≤1 次，harness 熔断）→ 复验；
- **护栏、配额与授权**：IP 限流、全站日上限、每日生成配额（准入 hold → 失败/取消/中断按 runId 幂等返还）、对象级授权（写接口校验 owner，跨 owner 404）、超时可取消、中文错误映射；
- **API 契约硬化（服务端标准）**：统一错误信封 `{ code, message, retryable, traceId }`（HTTP 与 SSE 共用）；写入接口 `Idempotency-Key` + `idempotency_keys` 唯一约束 + 响应重放；状态码口径（与 ADR-002 一致）：400 `INVALID_ARGUMENT`（参数 / 格式）、422 语义不满足（`VALIDATION_FAILED`、`RETRY_EXHAUSTED`、`QUOTA_EXCEEDED`）、409 `STATE_CONFLICT` / `IDEMPOTENCY_CONFLICT` / `CONFIRM_EXPIRED` / `HEAL_BUDGET_EXHAUSTED`、429 `RATE_LIMITED`（+ `Retry-After`）；`/api/health/live` 与 `/api/health/ready` 拆分；LLM 超时/断流视为结果未知不自动重发；
- **发布模式**：`latest / pinned`；预览 = 草稿环境，`/p/[slug]` = 发布环境；版本快照可回滚、不删历史。

### G4 · 可观测闭环：runs → 线上运维台 → 评测 → 反哺

- **runs 埋点**：LLM 调用与校验步骤全部落库（kind、status、model、tokens、cost_est、duration_ms、ttft_ms、error_code）；
- **`/admin` 线上运维台**：`ADMIN_TOKEN` 保护；成功率、P50/P95 时长、TTFT、成本、失败 Top、最近明细；
- **评测 harness**：`scripts/eval.mjs` + 10 条固定 prompts，输出可运行率、自愈触发/成功率、重试率、TTFT、时长、成本；
- **数据反哺**：根据首轮报告至少完成 1 轮调优，记录 before / after；
- **工程保障**：GitHub Actions CI（typecheck + test + build）；`scripts/migrate.ts`（`pnpm db:migrate`）；新表双驱动契约测试。

### 核心指标（SLO）

| 指标 | 目标 | 采集 |
|---|---|---|
| 主链路成功率（E2E） | 100% | `pnpm e2e` |
| 评测集可运行率（10 prompts） | ≥ 95% | `scripts/eval.mjs` |
| 创建 → 计划可审阅（TTFP） | P50 ≤ 8s | runs |
| 批准 → 版本可用 | P50 ≤ 60s / P95 ≤ 90s | runs.duration_ms |
| Builder 首 token 延迟 | P50 ≤ 3s | runs.ttft_ms |
| 运行时自检覆盖率 | 100% | runs |
| 自愈修复成功率 | ≥ 60% | runs |
| 状态机悬挂 | 0 | 单测 + 线上运维台 |
| 线上生成失败率 | ≤ 5% | 线上运维台 |
| 单次初始生成成本 | ≤ ¥0.15（qwen3.8-flash 基准） | runs.cost_est |
| 错误响应带 `code / retryable / traceId` | 100% | 契约测试 + smoke |

---

## 3. 现状与差距 〔已交付〕现状 → 〔本期目标〕目标

现有工程基础：单文件 HTML 生成 + 第二 origin 预览沙箱 + 对话迭代 + 版本回滚 + 自愈 + `/p/[slug]` 发布；`Store`（SQLite / Postgres 双驱动）；`qwen3.8-flash` 实测：待办 42.9s · 5,571 tokens · 293 行，迭代 43.0s，番茄钟 53.6s · 7,825 tokens · 483 行。

| 能力 | Atoms（官方可见） | 现状 | v1.0 目标 |
|---|---|---|---|
| 角色化编排 | Mike 出 brief、@ 指派专家；Team Mode 按需组队 | 固定 3 角色线性 | Mike 分诊 + Emma / Bob / Alex / Healer 按需上场 |
| 计划审批（HITL） | 计划可审阅 + 待办可编辑后审批；Ask Human | 无 | `plans` 表 + `review / fast` + 审批 API |
| 确定性校验 | 自动终端错误检测、AI Code Review、page validation、Issue Report → Resolve | 仅 HTML 抽取/补齐/可用性检查 | 契约校验 + 隐藏 iframe 运行时探测 + 受控重试 |
| 自愈 / 可恢复 | Issue Report → Resolve；build task resume；版本 Revert / Restore | 仅用户侧报错触发 | 构建后自动探测 → 自愈 → 复验（闭环） |
| 可观测 | per-message Credits usage；版本评分反馈；Analytics；Issue 日志 | 无 runs / 无评测 | runs + `/admin` + eval + 数据调优 |
| 发布 | 公开链接；预览与生产分离；Update 步骤；Live App Version；Security scan | 仅始终最新 | `latest / pinned` + 环境分离 |
| 模型路由 | 21+ 模型 + Atoms Router；默认模型可选 | env 单模型 | 模型注册表 + 阶段路由 + 成本估算 |
| Race / Visual Editor / Cloud / Credits / 社区 | Race（四类评分，Max 档）、Visual Editor、Atoms Cloud、credits、Discover/Remix | 无 | 不做（P1 实验 / v1.x） |
| 增长 Agent / 多模态 | Sarah / Adrian / David；视频、图像、PPT、3D、移动端 | 无 | 不做（v2.0） |

---

## 4. 范围 〔本期目标〕

### P0 · 本期必做（主链路）〔本期目标〕

| 编号 | 模块 | 内容与验收 | 档位 |
|---|---|---|---|
| NUC-101 | 编排 | **Mike 分诊**：`{complexity, roles[], skipped[], summary}`；`simple → Emma+Alex`、`standard → +Mike`、`complex → +Bob`；解析失败兜底；SSE `triage` | 必做 |
| NUC-102 | 编排 | **计划 2.0**：`plans` 表版本化；Emma 规格 + Bob 蓝图（pages / dataModel / interactions）；计划卡可编辑 | 必做 |
| NUC-103 | 编排 | **计划审批门**：`review`（默认）/ `fast`；`POST /api/projects/:id/plan` `approve\|edit\|replan`（`replan` 分支为争取项）；SSE `plan_draft / plan_approved` | 必做 |
| NUC-104 | 编排 | **阶段模型路由（可选，默认关闭）**：`models.ts` 注册表（id / 端点 / 单价 / 角色 / maxOutput）；fast / coder；未配置 `LLM_MODEL_FAST` 时全部阶段用 `LLM_MODEL`，配置后启用；env 覆盖；写入 runs | 争取 |
| NUC-111 | 执行 | **状态机**：7 状态、迁移表锁定、出口收敛、超时回落；刷新恢复轮询 | 必做 |
| NUC-112 | 执行 | **产物契约校验**：9 项检查 + 截断检测；不通过回灌模型修复（≤1 次，harness 封顶） | 必做 |
| NUC-113 | 执行 | **运行时探测 + 自愈**：探测握手（`probe_request` → 客户端隐藏 iframe + bridge 2.5s → `POST /probe`）→ 错误回灌 Healer，模型决定修复 → 复验；每版本 ≤1 次熔断 | 必做 |
| NUC-114 | 执行 | **护栏、配额与授权**：IP 限流、全站日上限、每日生成配额（默认 20；准入 hold → 失败/取消/中断按 runId 幂等返还）、对象级授权（写接口 owner 校验、跨 owner 404）、可取消、中文错误 | 必做 |
| NUC-116 | 执行 | **API 契约硬化**：统一错误信封（`code / message / retryable / traceId`）；`Idempotency-Key` + `idempotency_keys` 唯一约束 + 响应重放（`POST /projects`、`POST /plan`）；状态码：400 参数 / 422 语义（`VALIDATION_FAILED`、`RETRY_EXHAUSTED`、`QUOTA_EXCEEDED`）/ 409 状态与幂等冲突、确认过期 / 429 限流（`RATE_LIMITED` + `Retry-After`） | 必做 |
| NUC-117 | 执行 | **并发与恢复硬化**：`active_run_id` fencing CAS；reaper 回收非终态超时 → `error(INTERRUPTED)`；审批过期 `plans.expires_at` → `CONFIRM_EXPIRED`；LLM 超时/断流不自动重发 | 必做 |
| NUC-118 | 执行 | **健康探针**：`/api/health/live`（进程活，不查依赖）、`/api/health/ready`（DB ping，失败 503）、`/api/health` 兼容别名 → ready | 必做 |
| NUC-115 | 执行 | **发布模式**：`latest / pinned` + `published_version_id` + 发布浮层 | 必做 |
| NUC-121 | 观测 | **runs 埋点**：LLM 调用 + 校验/探测/重试全部记录（含 `prompt_version`、ttft_ms、cost_est、error_code；`traceId = runId`） | 必做 |
| NUC-122 | 观测 | **`/admin` 线上运维台**：`ADMIN_TOKEN`；成功率、P50/P95/P99 时长、TTFT、成本、失败 Top、最近 runs 明细（最小版 = 指标卡 + 最近 runs 表；图表细节为争取项） | 必做 |
| NUC-123 | 评测 | **eval harness**：`scripts/eval.mjs` + `docs/eval/prompts.json`（10 条）→ 报告落盘 | 必做 |
| NUC-124 | 评测 | **数据反哺调优**：≥1 轮 before/after（提示词 / 路由 / max_tokens / 重试策略） | 必做 |
| NUC-125 | 工程 | **CI**：GitHub Actions typecheck + test + build | 必做 |
| NUC-126 | 工程 | **显式 migration**：`scripts/migrate.ts`（`pnpm db:migrate`）+ `schema_migrations`（expand/contract、只增不删、幂等；SQLite / Postgres 共用；**生产不自动建表**，启动只校验版本）+ 新表契约测试 | 必做 |
| NUC-127 | 测试 | **回归补齐**：解析兜底、新表契约、审批门/自检自愈/发布模式 E2E（`live-check` 更新为争取项） | 必做 |
| NUC-128 | 交付 | **部署与交付物**：线上部署 + 种子 Gallery + 手机/无痕实测；README v1.0、发布说明、2 分钟演示录屏 | 必做 |

### P1 · 可选增强（主链路稳定后；实验开关，不进默认路径）〔后续〕

| 编号 | 内容 |
|---|---|
| NUC-131 | Race Mode：N=2 并行候选 + 三级评分（结构/运行时/启发式，可选 Judge）+ 对比采纳 |
| NUC-132 | Visual Editor：点选高亮 → selector → 定向修改 → 新版本 |
| NUC-133 | Cloud Lite：`app_data` + Data API + app token + `window.nucleusData` SDK + 数据面板 |
| NUC-134 | Credits 账本：每日发放、按 tokens 扣费、失败返还、流水 |
| NUC-135 | Discover / Remix：公开作品流、标签、点赞、一键 Remix + 来源署名 |
| NUC-136 | 版本 diff：行级 LCS，发布前对比已发布版本 |
| NUC-137 | 长任务恢复：jobs 表 + worker + SSE 订阅恢复 |

### 不做（v1.0 Out of Scope）〔后续〕

Race（默认路径）、Visual Editor、Cloud Lite、Credits 账本、Discover/Remix → P1 实验 / v1.x；OIDC 登录与协作、自定义域名、GitHub 同步导出、对象存储、Stripe → v1.x；增长 Agent（SEO/Ads/数据分析）、多模态、多文件工程 + 真实沙箱 → v2.0；微服务拆分 / K8s → 不做。

---

## 5. 关键设计 〔本期目标〕（基于〔已交付〕v0.9 基础）

### 主链路时序图（Golden Path · review 模式）

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户（Home / Workspace）
  participant P as Probe Executor（隐藏 iframe · 第二 origin）
  participant API as API 层（Route Handler）
  participant O as Orchestrator
  participant A as 模型角色（Mike / Emma / Bob / Alex / Healer / Editor）
  participant S as Store（SQLite / Postgres）

  Note over U,S: 请求 1 · 创建与规划（review 默认；fast 自动批准并在同一请求内继续构建）
  U->>API: POST /api/projects {prompt, mode}（Idempotency-Key）
  API->>S: 幂等检查 · 限流 · 配额 hold · createProject（planning，active_run_id=runId）
  API->>O: runPlanning（runId）
  O->>A: Mike 分诊 → TriageResult
  O-->>U: SSE project · stage · triage
  O->>A: Emma 计划 → Plan（complex 时追加 Bob 蓝图）
  O->>S: plans（draft）· runs（triage / plan）· CAS planning→awaiting_approval
  O-->>U: SSE plan_draft · done（awaiting_approval）

  Note over U,S: 请求 2 · 审批门 → 构建（replan 回到规划；fast 跳过本段审批步骤）
  U->>API: POST /api/projects/:id/plan {action=approve / edit / replan}
  API->>S: 校验 awaiting_approval 与计划未过期 · CAS → building / planning（新 runId）
  API->>O: runBuild（runId），replan 为 runReplan
  O-->>U: SSE plan_approved
  O->>A: Alex 流式生成 HTML
  A-->>U: SSE delta
  O->>O: html.validate（9 项契约 + 截断检测）
  alt 静态校验存在 blocker 且重试未满 1 次
    O->>A: 回灌 VerifyReport → 模型修复（≤1 次）
  end
  O->>S: versions（候选版本）· runs（build / validate）· CAS building→verifying
  O-->>U: SSE verify（static）· probe_request（versionId, windowMs=2500）· done（verifying）

  Note over U,S: 请求 3 · 客户端运行时探测 → 自愈（每版本 ≤1 次）
  U->>P: 加载 /api/versions/:id/raw?bridge=1（隐藏 iframe · 2.5s）
  P->>P: 采集 runtime-error（忽略 ResizeObserver 噪音）
  P->>API: POST /api/projects/:id/probe {versionId, ok, issues}
  API->>O: runProbeResult（versionId, ok, issues）
  O->>S: runs（probe）
  O-->>U: SSE verify（probe）
  alt 探测 ok
    O->>S: CAS verifying→ready（current_version_id=候选版本）
    O-->>U: SSE version · done（ready）
  else 运行时错误且该版本未自愈过（hasHealChild=false）
    O->>S: CAS verifying→healing
    O->>A: Healer（当前 HTML + 错误回灌）→ 修复产物
    O->>O: html.validate（heal）
    O->>S: versions（heal，parent=候选版本）· runs（heal / validate）· CAS healing→verifying
    O-->>U: SSE heal（ok=true）· probe_request（再次探测）
  else 自愈预算耗尽（heal 版本 / 已有 heal 子版本）
    O->>S: CAS → ready（保留旧版本）或 error（无旧版本，返还配额）
    O-->>U: SSE heal（ok=false）· error（HEAL_BUDGET_EXHAUSTED）· done
  end

  Note over U,S: 请求 4 · 迭代 / 回滚 / 发布 / 观测
  U->>API: POST /api/projects/:id/messages {content} → Editor 迭代（复用校验→探测→自愈）
  U->>API: POST /api/projects/:id/rollback 或 /publish {mode=latest / pinned}
  API->>S: 更新 current_version_id / publish_mode / published_version_id
  U->>API: GET /api/admin/runs（ADMIN_TOKEN）→ 读 runs 指标与明细
```

> 图 2：主链路完整时序（review 模式）。要点：**审批门拆两段请求**（规划 / 构建，各落在 300s 内）；**fencing**（每次用户动作生成新 `runId` 写入 `active_run_id`，状态迁移用 CAS `status + active_run_id` 保证唯一写者）；**有界修复**（静态校验 ≤1 次回灌、运行时自愈 ≤1 次/版本）；**迭代 / 回滚 / 发布**（`/messages` 复用同一 校验→探测→自愈 闭环；`/rollback` 只切 `current_version_id` 不删历史；`/p/[slug]` 按 `publish_mode` 读 pinned 版本或 current）。`fast` 模式在请求 1 内自动批准并直接进入构建。

### 编排状态机（〔本期目标〕）

```
创建 → planning → awaiting_approval ─(批准/编辑/自动)─▶ building → verifying ─▶ ready
          │              │                                  │           │
          │              └─(重规划)─▶ planning                │           └─(运行时错误)─▶ healing ─▶ verifying
          └─(失败/超时)──────────────────────────────────▶ error ◀─(校验失败重试 1 次仍失败 / 取消 / 超时)
```

- `fast` 模式：`planning` 完成直接 `building`（计划仍落库）；`awaiting_approval` 不上锁，可编辑/重规划/放弃；
- 任何非终态超时/中断 → `error`；已有旧版本时保留旧版本为 current；
- 自愈熔断：同一版本最多 1 次 `healing`，heal 产物只复验不再自愈。

### 角色 · 工具 · 循环（〔本期目标〕，详见 ADR-001 / ADR-002）

| 角色（Agent） | 职责 | 工具 | 产物 |
|---|---|---|---|
| Mike（Team Lead） | 分诊、派单、发起审批、汇总 | `project.read` | `TriageResult` + `Brief` |
| Emma（产品） | 规格 / 计划（可被用户编辑） | `project.read` | `Plan` |
| Bob（架构，按需） | 复杂需求的页面 / 数据 / 交互蓝图 | `project.read` | `Blueprint` |
| Alex（工程） | 流式生成；依校验/探测观察结果重写或修复 | `project.read` `app.write` `html.validate` `runtime.probe` | `AppArtifact` |
| Healer（修复分支） | 依据错误与上下文最小修复 | 同上 | `AppArtifact` |
| editor（迭代） | 按修改要求生成新版本 | 同上 | `AppArtifact` |

每个 Agent 内部：`Plan → Act（工具）→ Observe（校验/探测/错误）→ Repair`。动作以工具调用语义表达（如 `app.write(html)`），runner 执行白名单工具并把 `ToolResult` 作为观察回灌；修复 / 重试由模型决定，harness 计数封顶（≤1）。`version.snapshot` 由 orchestrator 在通过校验后调用（系统动作，非模型触发）。完整组件、时序与探测握手见 [agent-architecture.md](agent-architecture.md)。

### SSE 事件（〔本期目标〕，封套 `{v:1, ts, type, …}`）

`project` · `stage` · `triage` · `plan_draft` · `plan_approved` · `delta` · `verify`（stage: static|probe）· `probe_request`（versionId, windowMs）· `heal` · `version` · `error`（含 `code`）· `done`（终态）。

- `done` 永远最后一帧；`error` 可出现在 `done` 之前；
- 探测握手：`probe_request{versionId, windowMs}` → 客户端隐藏 iframe 探测 → `POST /api/projects/:id/probe {versionId, ok, issues[]}`；等待超时按 `pass-with-warning`；
- 预留（v1.x）：`race_started / candidate_delta / candidate_scored / race_adopted`、`credits`、`job_resumed`；
- 消费端忽略未知事件 / 字段 / 枚举值。

### 数据模型与库表设计（〔本期目标〕）

**存储选型（双驱动）**：本地默认 **SQLite**（`node:sqlite`，`DATABASE_PATH=./data/app.db`，WAL 模式），线上配置 `DATABASE_URL`（兼容 `POSTGRES_URL`）切 **PostgreSQL**（`pg` Pool，线上 Render + Neon）。两套驱动实现同一个异步 `Store` 接口（[store/types.ts](../src/lib/store/types.ts) → [store/sqlite.ts](../src/lib/store/sqlite.ts) / [store/pg.ts](../src/lib/store/pg.ts)），由**同一份共享契约测试**（SQLite 与 PGlite 真实 PG 引擎跑同一套断言）保证行为一致；为什么不做全 Postgres / 全 SQLite 的取舍与升级触发见 §5「关键取舍」中的存储焦点决策。当前本地 `.env.local` 未填 `DATABASE_URL` → 使用 `./data/app.db`；线上配置 `DATABASE_URL` → Neon Postgres；两库数据互不相通。

**通用约定**：主键 `id` 为应用层生成的 UUID（`crypto.randomUUID()`）；时间戳全部为 epoch ms（SQLite `INTEGER` / PG `BIGINT`，读出为 `number`）；枚举以 `TEXT` 存、TS 类型约束；JSON 字段（`content_json` / `plan_json` / `meta_json`）以序列化字符串存、映射层 `JSON.parse/stringify`；**不建数据库级外键**，关联由应用层维护（`deleteProject` 手动级联删除该项目的 messages / versions / plans / runs）；全部 SQL 参数化。

```mermaid
erDiagram
  projects ||--o{ plans : project_id
  projects ||--o{ messages : project_id
  projects ||--o{ versions : project_id
  projects ||--o{ runs : project_id
  projects }o--o| versions : current_version_id
  projects }o--o| versions : published_version_id
  versions ||--o{ versions : "parent_id (edit / heal)"
  projects ||--o{ jobs : project_id
  projects ||--o{ run_events : project_id
  wallets ||--o{ credit_ledger : owner
```

> 基础设施表 `jobs` / `run_events` / `rate_limits` 由 [ADR-003](adr/ADR-003-infrastructure-hardening.md) 引入（迁移 `002_infra`）；商业化表 `wallets` / `credit_ledger` 由 [ADR-004](adr/ADR-004-credits-billing.md) 引入（迁移 `003_billing`），属于 v1.2/v1.4 能力的提前落地；原 8 表为业务主数据，新增表不改变冻结契约。

#### 13 张表总览

| 表 | 作用 | 主键 | 关键约束 / 索引 |
|---|---|---|---|
| `schema_migrations` | 迁移版本登记 | `version` | 当前 `003_billing` |
| `projects` | 项目主表：状态机、发布指针、fencing token | `id` | `slug` UNIQUE；状态迁移按 `status + active_run_id` 做 CAS |
| `plans` | 计划版本化（审批门） | `id` | `UNIQUE(project_id, version)` |
| `messages` | 对话 / 事件流水 | `id` | `INDEX(project_id, created_at)` |
| `versions` | 产物快照（HTML 整文件版本树） | `id` | `UNIQUE(project_id, number)`、`INDEX(project_id, number)` |
| `runs` | LLM / 工具调用 trace（append-only） | `id` | `INDEX(project_id, created_at)`、`INDEX(run_id)` |
| `quotas` | 每 owner 每日生成配额 | `(owner, day)` | 复合主键；`day` 为 UTC `YYYY-MM-DD` |
| `idempotency_keys` | 幂等键 + 响应重放 | `(owner, key)` | 复合主键（`UNIQUE(owner, key)` 即幂等锁） |
| `jobs` | 持久化任务队列（planning / build / replan / edit / probe / heal） | `id` | `INDEX(status, available_at, created_at)`、`INDEX(project_id, created_at)`、`INDEX(run_id)` |
| `run_events` | SSE 事件持久化（断线续传 / 回放） | `id`（全局递增） | `INDEX(project_id, id)`、`INDEX(run_id, id)`、`INDEX(created_at)` |
| `rate_limits` | 固定窗口限流桶（每 IP 每小时 + 全站日上限） | `bucket` | `INDEX(reset_at)` |
| `wallets` | 每 owner 积分钱包余额（初始 0） | `owner` | `balance >= 0`（由 `applyCreditEntry` 原子保证） |
| `credit_ledger` | 积分流水（`recharge` / `hold` / `settle` / `refund`） | `id` | `UNIQUE(owner, type, ref_id)`（幂等键）、`INDEX(owner, created_at)` |

#### 表字段设计

- **`schema_migrations`**：`version`（PK，当前 `001_v1_0`）、`applied_at`（ms）。运行时只校验当前版本是否存在，不自动建表 / 改 schema。
- **`projects`**：`id`、`slug`（UNIQUE，发布短链）、`owner`（匿名 owner UUID，种子项目为 `seed`）、`is_seed`（0/1）、`title`、`initial_prompt`、`status`（7 状态：`planning / awaiting_approval / building / verifying / healing / ready / error`，`racing` 预留）、`current_version_id`（当前生效版本）、`active_run_id`（**fencing token**：每次用户动作的新 `runId`；CAS 同时匹配 `status + active_run_id`，rowcount=1 才是唯一写者）、`publish_mode`（`latest / pinned`）、`published_version_id`（pinned 固定版本）、`created_at`、`updated_at`。
- **`plans`**：`id`、`project_id`、`version`（项目内递增，`UNIQUE(project_id, version)`）、`status`（`draft / approved / edited / superseded / expired`）、`content_json`（`Plan` + 可选 `blueprint`）、`edited_by_user`（0/1）、`created_at`、`approved_at`、`expires_at`（默认 7 天，过期 → `expired` + 项目 `error(CONFIRM_EXPIRED)`）；每轮规划 `MAX(version)+1` 新建，旧计划 `superseded`。
- **`messages`**：`id`、`project_id`、`role`（`user / assistant`）、`kind`（`prompt / edit / heal / plan / result`）、`content`、`version_id`（可选）、`created_at`；索引 `(project_id, created_at)`，供工作台时间线按序读取。
- **`versions`**：`id`、`project_id`、`number`（项目内递增，`UNIQUE(project_id, number)`；单条 `INSERT ... SELECT COALESCE(MAX(number),0)+1` 原子分配）、`kind`（`initial / edit / heal`）、`html`（完整单文件快照）、`summary`、`plan_json`、`model`、`prompt_tokens`、`completion_tokens`、`duration_ms`、`parent_id`（版本链：`edit` 指向被改版本、`heal` 指向被修复版本；`hasHealChild(parent_id)` 判自愈预算）、`created_at`；回滚 / 发布只切 `projects` 指针，不删历史。
- **`runs`**：`id`（步骤主键）、`project_id`、`run_id`（一次用户动作的令牌，一个 run 对 N 行 steps）、`kind`（`triage / plan / build / edit / heal / validate / probe / retry`）、`agent`、`tool`、`status`（`succeeded / failed / cancelled`）、`model`、`prompt_version`、`prompt_tokens`、`completion_tokens`、`cost_est`、`duration_ms`、`ttft_ms`、`error_code`、`meta_json`（只存摘要，不存完整 prompt 与密钥）、`created_at`；`/admin` 与 `scripts/eval.mjs` 读同一份 runs。
- **`quotas`**：`owner` + `day`（复合 PK）、`used`、`limit_value`、`updated_at`；准入用 `INSERT ... ON CONFLICT DO UPDATE` + `UPDATE ... SET used = used + 1 WHERE used < limit` 原子判断扣减，失败 / 取消 / 中断 `refundQuota` 减 1（不低于 0）；v1.0 无 runId 维度账本（简化，账本对账留 v1.2）。
- **`idempotency_keys`**：`owner` + `key`（复合 PK）、`endpoint`、`request_hash`（请求体 SHA-256）、`resource_id`、`response_status`、`response_body`、`created_at`；生命周期 = 只读检查 → 准入 → `INSERT` 原子占位 → 执行；资源创建失败 `DELETE` 回滚；`response_body` 为资源指针 JSON（`{ projectId, slug, replayed: true }`，SSE 流不可重放）；覆盖 `POST /projects`、`POST /project/:id/plan`。
- **`jobs`（基础设施，ADR-003）**：`id`、`project_id`、`run_id`、`kind`（`planning / build / replan / edit / probe / heal`）、`payload_json`、`status`（`queued / running / succeeded / failed / cancelled`）、`attempts`、`max_attempts`（默认 2）、`available_at`、`lease_expires_at`、`worker_id`、`cancel_requested`（0/1）、`last_error`、`created_at`、`updated_at`；`claimJob` 原子领取（SQLite `UPDATE ... RETURNING` / PG `FOR UPDATE SKIP LOCKED`）+ 租约心跳 + 过期重领/超限置 `failed`；路由入队、worker 调 orchestrator，状态迁移仍由 `projects.active_run_id` CAS fencing 保证唯一写者。
- **`run_events`（基础设施，ADR-003）**：`id`（SQLite AUTOINCREMENT / PG SERIAL，全局递增，作为 SSE `id:` 与 `Last-Event-ID` 游标）、`project_id`、`run_id`、`type`、`payload`（完整 SSE 事件 JSON）、`created_at`；reaper 惰性清理超过 `SSE_EVENT_RETENTION_MS`（默认 7 天）的事件；`GET /api/projects/:id/events` 按 `afterId` / `runId` 回放并跟随。
- **`rate_limits`（基础设施，ADR-003）**：`bucket`（PK，如 `rate:ip:<ip>:<hourWindow>` / `rate:global:<day>`）、`count`、`reset_at`、`updated_at`；`hitRateLimit` 原子 upsert 累加，替代进程内计数（多实例一致）；过期限流桶由 reaper 清理；Redis 替换边界为 `Store.hitRateLimit`。
- **`wallets`（商业化 Phase 1，ADR-004）**：`owner`（PK）、`balance`（整数积分，新 owner 初始 0）、`updated_at`；余额不足（含 0）时 Agent 入口返回 `402 INSUFFICIENT_CREDITS`；种子项目（`owner='seed'`）跳过计费。
- **`credit_ledger`（商业化 Phase 1，ADR-004）**：`id`（PK）、`owner`、`type`（`recharge` / `hold` / `settle` / `refund`）、`amount`（带符号余额变动）、`balance_after`、`ref_id`（`runId` 或充值订单号）、`meta_json`、`created_at`；唯一索引 `(owner, type, ref_id)` 作为幂等键；`applyCreditEntry` 原子改余额 + 写流水（负数要求余额充足，否则不生效不写流水）；计费生命周期：准入冻结 `hold`（review 规划 8 / fast 32 / 构建 24 / 迭代 16 / 修复 16，env 可调）→ run 收口按 `runs` 实际 tokens 结算（`ceil(tokens / CREDIT_TOKEN_UNIT)`，上限 hold，差额退回）或失败 / 取消 / 中断 / 熔断 / reaper 回收全额退回；Phase 1 充值码 = `ADMIN_TOKEN`（Mock 支付，不落库）；真实 Stripe 支付留 Phase 2。

**runId 约定**：`runId` 是每次用户动作（创建 / 批准 / 迭代 / 重试 / 手动修复）由 orchestrator 分配的唯一令牌，同时写入 `projects.active_run_id` 作为 fencing token；`runs` 表每行是一个步骤（一次 LLM 调用、一次校验、一次探测等），`runs.run_id` 指向所属 run——一个 run 对应 N 行 runs，`runs.id` 只是步骤主键。**已建索引**：`plans(project_id, version)`（唯一）、`messages(project_id, created_at)`、`versions(project_id, number)`（唯一 + 普通）、`runs(project_id, created_at)`、`runs(run_id)`；**后续可加**：`runs(kind, created_at)`、`projects(owner, updated_at)`、`projects(is_seed, updated_at)`。

#### 跨驱动类型映射与一致性保障

| 逻辑类型 | SQLite | PostgreSQL | 说明 |
|---|---|---|---|
| 文本 / 枚举 / JSON / UUID | `TEXT` | `TEXT` | JSON 序列化为字符串，应用层解析 |
| 时间戳（ms） | `INTEGER` | `BIGINT` | 读出统一转为 `number` |
| 计数 / 布尔 | `INTEGER` | `INTEGER` | 布尔用 0 / 1 |
| 成本估算 | `REAL` | `DOUBLE PRECISION` | `runs.cost_est` |

- **双驱动平权**：新增查询必须同时在 `sqlite.ts` 与 `pg.ts` 实现，并在 [store/store.test.ts](../src/lib/store/store.test.ts) 的共享契约里覆盖（CRUD、CAS、版本号 / 计划号唯一递增、messages / runs、配额 hold / refund、幂等占位 / 删除回滚、reaper 回收、级联删除）；smoke 与 E2E 在两端验证（本地 `pnpm pg:test-server` + `DATABASE_URL` 可跑 PG 链路；PGlite socket 并发下 `PG_POOL_MAX=1` 更稳）。
- **迁移纪律**：变更经 `scripts/migrate.ts`（`pnpm db:migrate`）显式执行——幂等建表 / 补列（expand，只增不删）+ 登记 `schema_migrations`（当前 `MIGRATION_VERSION = '003_billing'`）；**生产不自动建表 / 改 schema**，运行时 `autoSchema: false` 启动校验版本（SQLite 启动即校验，Postgres 首次使用时校验），未迁移直接报错。
- **基础设施硬化（2026-12-22 提前落地，详见 [ADR-003](adr/ADR-003-infrastructure-hardening.md)）**：持久化任务队列 `jobs` + worker（内联 / `pnpm worker`，租约 + 心跳 + 取消）、SSE 事件持久化与 `Last-Event-ID` 断线续传（`run_events`）、DB 限流（`rate_limits`）、OTLP/HTTP APM（`APM_OTLP_ENDPOINT`，`traceId = runId`）、不可变版本 HTML 缓存 + ETag、可选只读副本（`DATABASE_READ_URL`，仅报表 / Gallery 弱一致读）。权威状态 / 授权 / 幂等 / 队列 / 事件一律走主库；Redis 限流与 worker 池仍留后续（替换边界已收敛）。
- **商业化 Phase 1（2026-12-22 提前落地，详见 [ADR-004](adr/ADR-004-credits-billing.md)）**：积分钱包 `wallets` + 流水账本 `credit_ledger`；准入冻结 → run 收口按实际 tokens 结算 / 失败取消中断全额退回（按 `runId` 幂等）；余额 0 / 不足返回 `402 INSUFFICIENT_CREDITS`，不允许使用 Agent；Mock 支付 Provider 以 `ADMIN_TOKEN` 作为充值码（`/api/billing/recharge` + `/billing` 页面，错误 401 / 尝试限流）；真实 Stripe 收款、订阅周期、发票 / 退款与订单表留 Phase 2。

### 云端部署与运维（〔本期目标〕）

> **实际落地（2026-12-21，〔已交付〕）**：Vercel 注册被风控拦截，改用 **Render Web Service + Neon**（Blueprint [`render.yaml`](../render.yaml) · Singapore · free 计划 · `main` 推送自动部署）。构建 `npx --yes pnpm@9.15.4 install --frozen-lockfile && npx --yes pnpm@9.15.4 build`（Render 全局 `node_modules` 只读）；启动 `node scripts/migrate.ts && ./node_modules/.bin/next start -H 0.0.0.0 -p $PORT`；`healthCheckPath: /api/health/ready`；`DATABASE_URL` / `ADMIN_TOKEN` / `LLM_API_KEY` 在控制台填（`sync: false`）。线上核验：`/api/health` → `{ok:true, db:"postgres", llm:{mode:"mock"}}`；`/`、`/admin`、`/debug` 与 3 个种子发布页 `/p/*` 均 200。**待补**：`NEXT_PUBLIC_PREVIEW_ORIGIN` 暂空（预览退化为同源，隔离弱化）、Render 未填自有 `LLM_API_KEY`（自动 Mock）、免费版 15 分钟休眠（首访冷启动 30–60s）。下方「默认 Vercel + Neon」拓扑保留为原方案与备选。

**拓扑（默认 Vercel + Neon）**

| 组件 | 部署形态 | 说明 |
|---|---|---|
| 主站（Web + API + SSE） | Vercel（Next.js App Router，Node runtime；生成类路由 `maxDuration = 300`） | 主域名；SSE 全程流式保活 |
| 预览第二 origin | 同一部署绑定的第二个域名（如 `preview.example.com`） | `NEXT_PUBLIC_PREVIEW_ORIGIN` 构建期内联；iframe 与宿主不同源，保住原生 localStorage 与同源策略隔离 |
| 数据库 | Neon Postgres（pooled 连接串；`PG_POOL_MAX ≤ 2`） | 单一事实源；SQLite 仅本地 / 单机卷备选 |
| LLM 出口 | OpenAI 兼容端点（HTTPS） | 仅服务端调用；`LLM_TIMEOUT_MS` 控超时；超时 / 断流视为结果未知，不自动重发 |
| 运维入口 | `/admin`（`ADMIN_TOKEN` 保护）、`/api/health/live`、`/api/health/ready` | 探针与线上运维台不暴露密钥，不记录 prompt 全文 |
| 备选 | Docker Compose（app + Postgres）或单机 SQLite 卷 | Vercel 不可用时的降级路线；同一镜像多阶段构建，Next standalone |

**环境变量矩阵**

| 变量 | 线上 | 说明 |
|---|---|---|
| `DATABASE_URL` | 必需 | Neon pooled 连接串（`sslmode=require`）；未设置时回退本地 SQLite（`DATABASE_PATH`） |
| `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL` | Live 必需 | 自有模型凭据，只在服务端读取；未配置 `LLM_API_KEY` 自动进入 Mock |
| `LLM_MODEL_FAST`（可选 `LLM_MODEL_PLANNER_MODEL`） | 可选 | 默认不配置 → 全部阶段用 `LLM_MODEL`（单模型）；配置后启用阶段路由 |
| `LLM_MAX_OUTPUT_TOKENS` / `LLM_TIMEOUT_MS` | 建议 | 截断与超时护栏；`LLM_PRICE_IN_PER_M` / `LLM_PRICE_OUT_PER_M` 用于 `cost_est` |
| `NEXT_PUBLIC_PREVIEW_ORIGIN` | 必需 | 第二 origin（构建期内联，修改后必须重新部署） |
| `ADMIN_TOKEN` | 必需 | `/admin` 与 `/api/admin/runs` 访问令牌 |
| `RATE_LIMIT_PER_HOUR` / `RATE_LIMIT_GLOBAL_DAILY` / `DAILY_GENERATION_QUOTA` | 建议 | 每 IP 每小时限流 / 全站日上限 / 每 owner 每日生成配额（默认 20） |
| `ALLOW_SEED` | 仅种子期 | Gallery 种子完成后关闭 |

**发布顺序与回滚**

1. `pnpm db:migrate`（显式 migration，`schema_migrations` 版本表；expand / contract、只增不删；**生产不自动建表**，应用启动只校验版本）；
2. 部署新版本（Vercel 构建期内联 `NEXT_PUBLIC_PREVIEW_ORIGIN`）；
3. 等 `/api/health/ready` 通过（DB ping，失败 503）且 `/api/health/live` 存活；
4. 跑 smoke（live）+ 一次真实生成冒烟；
5. 回滚：应用回退到上一部署；schema 只做 expand、向后兼容，无需同步回滚。

**Serverless 约束与应对**

| 约束 | 应对 |
|---|---|
| 单函数 300s 上限 | 审批门拆成两段请求（规划 / 构建），最坏路径 = 构建 + 1 次重试 / 自愈；线上实测 P95，超限切 Docker Compose |
| 实例无状态、内存不共享 | 每 owner 的每日配额落库（`quotas`，owner + day，准入 hold → 终态返还）；IP 限流与全站日上限是进程内计数，多实例下只作尽力而为，精确限流列 v1.4（Redis / 平台 WAF） |
| 冷启动 / 模型首包慢 | `/api/health/live` 与 `/ready` 分离；TTFT 以 `runs.ttft_ms` 观测 |
| 函数被杀 / 客户端断流 | `active_run_id` + reaper（读时惰性 + 可定时）回收非终态 → `error(INTERRUPTED)`，配额按 run 终态幂等返还 |

**外部依赖与降级**

| 依赖 | 拿不到时 |
|---|---|
| Vercel / Neon 账号 | Docker Compose（app + Postgres）或单机 SQLite 卷自托管 |
| 自有 LLM Key | 自动进入 Mock 模式（输出与真实模型同构，全流程可跑）；换真实 Key 只改 env |
| 第二域名 | 本地 `localhost ↔ 127.0.0.1` 自动互换；线上必须配置（未配置会退化为同源，仅限本地演示） |

### 产物契约校验清单（〔本期目标〕，NUC-112）

| 校验项 | 判定 | 不通过（回灌模型修复，≤1 次） |
|---|---|---|
| 完整文档 | doctype + html + body + `</html>` | 回灌修复 |
| 响应式基础 | 含 viewport（归一化补齐） | 自动补齐 |
| 资源内联 | 无 `<script src>`、无外链样式 | 回灌修复 |
| 脚本存在 | 含非空 `<script>` | 回灌修复 |
| 交互控件 | `button ≥ 2` 且 `input/select/textarea ≥ 1` | warning，不拦截 |
| 无占位 | 无 `TODO / FIXME / 占位` | warning，不拦截 |
| 体积区间 | 1.5KB ≤ size ≤ 80KB | 过小回灌修复；过大 warning |
| 输出截断 | `finish_reason ≠ length` | 回灌修复 |
| 运行时探测 | 2.5s 内 `runtime-error = 0` | 触发自愈（≤1 次）；仍失败标注「自检未通过」 |

### 兜底矩阵（〔本期目标〕）

| 场景 | 降级行为 |
|---|---|
| 分诊失败 / JSON 非法 | 默认 Emma + Alex |
| 计划解析失败 | 用需求首句兜底生成计划，仍停在审批门 |
| Bob 蓝图失败 | 仅保留 Emma 规格 |
| 模型路由未配置 | 全部阶段用 `LLM_MODEL` |
| 构建校验失败 | 回灌模型修复（≤1 次）；仍失败 → `error` + 原因 |
| 运行时探测超时 | 视为通过（warning），不阻塞交付 |
| 自愈失败 | 保留原版本并标注「自检未通过」 |
| 限流触发（每 IP 每小时 / 全站日上限） | 429 `RATE_LIMITED` + `Retry-After` + 提示语 |
| owner 每日配额耗尽（`quotas`） | 422 `QUOTA_EXCEEDED` + 剩余额度提示（语义不满足约束，对应 ADR-002） |
| 任意调用取消 / 失败 | 状态回 `error`（或 `ready` 保留旧版本）；写 runs；配额按 runId 返还 |
| 非法 / 冲突 / 重复 / 过期请求 | 400 `INVALID_ARGUMENT`（参数 / 格式）；422 `VALIDATION_FAILED`·`RETRY_EXHAUSTED`（语义校验）；409 `STATE_CONFLICT`·`IDEMPOTENCY_CONFLICT`·`CONFIRM_EXPIRED`·`HEAL_BUDGET_EXHAUSTED`；同键同 body 重放首次响应 |
| 进程中断 / 非终态超时 | reaper CAS 置 `error(INTERRUPTED)`；配额返还；LLM 调用不自动重发 |
| 未授权 / 跨 owner | 401 / 403 / 404（跨 owner 掩盖存在性）；`/probe` 仅接受当前 owner、runId、versionId |

### 关键取舍（〔本期目标〕）

> **定位声明**：Nucleus v1.0 不是 Atoms 的功能平替，而是对「AI 应用生成的可信交付链路」做的一次**垂直切片**。Atoms 用广度（8 角色 / Race / Cloud / Visual Editor / 增长 Agent）覆盖从想法到上线运营；v1.0 只保留能证明「每一步可解释、可恢复、可度量」的最小闭环。下面的取舍都服务于此——**主动放弃的每一项都写清代价与重新评估的触发条件**，而不是「没来得及做」。

**贯穿原则**：模型决定内容与修复（分诊角色 / 计划 / 代码 / 修复方案），harness 决定流程、校验通过与停止（重试 ≤1、自愈 ≤1/版本）；质量判定只用确定性信号，保证可复现、可单测、可审计。

#### 取舍总表（决策 → 备选 → 选择 → 代价 → 验证与升级触发）

| # | 决策点 | 备选方案 | 本期选择 | 明确代价（放弃什么） | 验证证据 | 升级 / 重评触发条件 |
|---|---|---|---|---|---|---|
| 1 | 生成物形态 | A 单文件 HTML；B 多文件 React/Vite + WebContainer/E2B；C 全栈应用 + 后端 / DB | **A** | 做不了复杂工程与真实后端；数据仅存 `localStorage`；迭代是整页重写，token 随 HTML 体积增长 | 产物即契约：9 项静态校验 + 2.5s 运行时探测 + 整文件快照/回滚；eval 可运行率 10/10 | 真实数据库 / 登录 / 支付 / 多人协作成为主需求，或整页重写成本成瓶颈 → v2.0 多文件 + 真实沙箱 + 后端生成 |
| 2 | 可靠性策略 | A Race Mode（生成前 best-of-N）；B 生成后确定性校验 + 运行时探测 + 有界自愈；C 不兜底 | **B** | 无多候选对比择优；首轮命中率依赖单模型；最坏路径仍受 300s 约束 | 注入坏产物 / 运行时错误按预期拦截或自愈；基线 eval 自愈触发 1/10、成功 1/1 | 单次通过率不达标，或并发 / 取消 / 队列地基就绪 → v1.1 Race-lite（N=2，确定性评分先行） |
| 3 | 编排执行模型 | A 同步 SSE + 审批门拆两段请求；B 任务队列 + worker + SSE 订阅续传 | **A → B（2026-12-22 已升级，ADR-003）**：保留两段请求与 SSE 事件协议，执行侧切持久化 `jobs` + worker + `run_events` 事件流（`Last-Event-ID` 续传、显式 `/cancel`）；单请求仍建议落在 300s 内 | 已承担队列 / 事件表与 worker 运维；at-least-once 重领（常驻容器或独立 worker 更稳），步骤账本 / exactly-once 留后续 | 审批门两段 E2E 覆盖；基线端到端 P50 61.7s / P95 149.2s，构建 P95 84.7s；smoke 新增事件回放校验、E2E 取消链路走 `/cancel` | 长任务大量出现 / 多租户扩缩容 → worker 池 + 步骤账本 + 断点续跑（v1.2） |
| 4 | 编排落地 | A 自研轻量 Orchestrator；B LangGraph.js / Mastra；C Temporal / Inngest | **A** | 无图编排 / checkpoint / interrupt，编排逻辑自行维护 | 零框架依赖，状态机 + CAS + SSE 与 Store 直连；契约单测覆盖 | 出现多步动态工具循环 / 跨请求断点续跑 / 超 300s 长任务 → v1.2 评估 LangGraph.js 或持久化工作流 |
| 5 | 运行时探测 | A 客户端隐藏 iframe + bridge；B 服务端 Playwright；C 不探测 | **A** | 依赖工作台在线；2.5s 窗口只认 `runtime-error`，可能漏慢错误；线上需配置第二 origin（Render 当前待配） | 隐藏 iframe 实测捕获注入 bug；eval 用 Playwright 做真实浏览器探测对照 | 需要无头 / 离线保证或移动端真机覆盖 → 服务端 Playwright 作为补充 |
| 6 | 人机协作 | A 默认停在计划审批（`review`）+ `fast`；B 全自动生成 | **A**（默认 `review`，保留 `fast`） | 多一次用户操作和一次状态迁移；两条路径都要维护与测试 | 计划编辑 / 重规划 / 批准 E2E；审批过期 `CONFIRM_EXPIRED`、`approve/edit/replan` 契约测试 | 高频轻量场景可切 `fast`；待办级审批 / Ask Human 随 v1.x |
| 7 | 预览隔离 | A 第二 origin + iframe `sandbox`；B 同源 `srcdoc` + storage shim | **A** | 部署多一个域名与构建期变量；本地依赖 `localhost ↔ 127.0.0.1` 互换 | 生成物可用原生 `localStorage` 且拿不到宿主 DOM / Cookie（E2E）；隐藏探测 iframe 同策略 | 线上第二域名为硬要求（已列 NUC-128 待办）；自托管用另一域名 / 端口 |
| 8 | 模型接入 | A 单模型 + 可选阶段路由（fast / coder）；B 21+ 模型市场；C 固定单模型不可配 | **A** | 默认单模型无快慢分流；无图像 / 多模态模型；路由是配置，不做模型自选 | `models.ts` 注册表 + env 覆盖 + Mock 回退；`runs` 记录实际 model / prompt_version | 成本或时延出现拐点、需要多模型对比 → 扩注册表 / 借鉴 Atoms Router 分层 |
| 9 | 可观测 | A `runs` 表 + 自建 `/admin` + eval 同源；B 只打日志；C 外部 APM / 告警 | **A + C（可选 OTLP APM 已落地，ADR-003）** | 自维护表结构与运维台；APM 仅 OTLP/HTTP JSON 导出（`APM_OTLP_ENDPOINT` 未配置即 no-op）、无批量聚合 / 重试 / 告警；runs 有少量写入放大 | `/admin` 与 `eval` 读同一份 runs；调优 before/after 可复现（dashboard 时长 −40% / tokens −48%）；`job.execute` / `llm.chat` / `tool.*` spans traceId=runId | 需要告警 / 批量采集 → 接 OpenTelemetry Collector 或告警系统（v1.4） |
| 10 | 存储与迁移 | A 全 PostgreSQL；B 全 SQLite；C 双驱动（本地默认 SQLite / 线上 Postgres）+ 显式迁移 | **C** | 每条查询与迁移双实现 + 契约对齐；不能依赖单库独有特性（JSONB / GIN / SQLite 扩展等） | 本地零配置零依赖（`node:sqlite`，可离线）；线上 `DATABASE_URL` 切 Postgres（pg Pool，Neon）；同一 `Store` 接口 + 同一份契约测试跑 SQLite 与 PGlite 保证行为一致；`schema_migrations` 启动校验、生产不自动建表；smoke 两端均通过 | 本地需要 PG 特性 / 压测 → docker-compose 或 `pg:test-server` 直接走 PG；多实例 / Serverless 线上只用 Postgres（已落地 Render + Neon）；读写分离 / 分库分表 / 多版本迁移回滚 → v1.4 |
| 11 | 服务端可靠性深度 | A 基础版（错误信封 / 幂等 / CAS / reaper / 授权 / 探针）；B 完整版（队列、租约心跳、Redis 限流、账本对账、灰度、APM） | **A → 部分 B（2026-12-22，ADR-003）**：队列 / 租约心跳 / 超时回收、DB 限流、OTLP APM 已提前落地；账本对账 / 灰度 / Redis 限流仍留 v1.2–v1.4 | 自建 jobs / run_events / rate_limits 维护；Redis 未强制引入（替换边界 `Store.hitRateLimit`）；APM 仅 OTLP/HTTP 导出、无告警/批量 | 错误信封 100%、幂等重放与冲突、CAS 单测、reaper 回收、health live/ready、infra 单测 10 项（限流/缓存/APM/队列） | 公开流量 / 多实例上来 → v1.2–v1.4 逐步替换（Redis 限流、worker 池、账本对账、告警） |
| 12 | 质量评分 | A 只用确定性信号；B LLM Judge / 嵌入相似度 | **A** | 无法评价「好看 / 贴合需求」等主观质量，只拦「不可运行」 | 校验清单确定可执行、可单测、可复现；错误码可解释 | 需要候选排序或 Race 评分 → v1.1 引入可选 Judge（非默认路径） |
| 13 | 范围 | A 可信主链路（G1–G4）+ 商业化 Phase 1；B 追 Atoms 广度（Race / Visual Editor / Cloud / Credits 完整计费 / 社区 / 增长） | **A**（2026-12-22 补商业化 Phase 1，ADR-004） | 无账号体系（匿名 cookie）；无 Atoms Cloud 后端托管；计费仅 Phase 1（积分钱包/账本 + Mock 充值码 = ADMIN_TOKEN；无真实支付 / 订阅 / 发票 / 退款 / 每日赠送 credits）；发布是应用内展示而非独立生产环境 | 本期 DoD 围绕主链路；黄金集 36 / 单测 129 / smoke 24 / e2e 23；余额 0 不可用 Agent | 主链路 DoD 通过后按 v1.1–v2.0 逐项补；商业化 Phase 2 接 Stripe Checkout / Subscription / Webhook |
| 14 | 实现栈与演进 | A 单一 TS/Node（Next.js 全栈）；B 一开始拆微服务 Go/Python worker | **A** | 单体受 Serverless 生命周期限制；重计算任务无 worker 池 | 同语言共享类型、CI 单管道；`Store` / `LLMProvider` 已接口化，便于后续拆 worker | 出现异构计算或长任务 → v1.4 worker 池 |

#### 焦点决策：为什么一期是「单文件 HTML」而不是全栈 / 多文件

这是与 Atoms 差距最大、也最容易被问「是不是跑偏」的一项，单独展开：

- **约束**：同步 SSE 必须落在 Serverless 300s 内；演示环境没有可用的服务端 Chromium / 容器沙箱；周期约 27h（T0→M4）；核心要证明「可信交付」而非「生成广度」。
- **为什么不是多文件 React/Vite + 沙箱**：更接近 Atoms，但会引入依赖安装、构建、浏览器内运行时与沙箱稳定性问题，单次时延和失败面显著放大，27h 内无法同时保证「可信闭环」与「稳定演示」。
- **为什么不是全栈 + 数据库 + 登录**：最接近 Atoms Cloud 的价值主张，但需要托管运行时、schema 迁移、密钥管理、隔离与计费，远超 v1.0 边界；在 Demo 里只能做成空壳，反而削弱「可信」叙事。
- **为什么单文件成立**：产物即契约——`extractHtml` / `normalizeDocument` 可抽可补；9 项静态检查 100% 确定性；可塞进 sandbox iframe 做 2.5s 运行时探测；版本 = 整文件快照，回滚 / 发布 / pinned 语义天然清晰；Mock 与真实模型输出同构，离线也能跑全流程。
- **明确代价**：没有真实后端与共享数据；复杂需求与多页面工程做不了；迭代整页重写，长会话 token 随 HTML 增长；`/p/[slug]` 是同应用展示页，不是独立生产环境。
- **升级触发与路径**：当「真实数据库 / 登录 / 支付 / 多人协作 / 复杂多文件工程」成为主需求，或整页重写 token 成本成瓶颈时，切 v2.0：多文件工程 + 真实沙箱（WebContainer / E2B）+ 生成后端 schema。v1.0 的契约（`AppArtifact`、工具白名单、SSE 信封 v1、`Store` 抽象、版本 / 发布模型）不写死在单文件上，可随之演进。

#### 焦点决策：为什么「本地 SQLite / 线上 Postgres」双驱动

- **选择**：本地默认 SQLite（`node:sqlite`，`DATABASE_PATH=./data/app.db`，WAL）；线上配置 `DATABASE_URL` 切 PostgreSQL（`pg` Pool，线上 Render + Neon）；两套驱动共用同一个异步 `Store` 接口，并由同一份共享契约测试（SQLite 内存库 + PGlite 真实 PG 引擎跑同一套断言）保证行为一致。当前本地与线上是两个独立的库，数据不互通。
- **为什么本地不直接全用 Postgres**：① 零配置开箱即跑（`pnpm install && pnpm db:migrate && pnpm dev`），评审无需 Docker / 云账号 / 网络；② 无 Key 时 Mock + SQLite 可完整离线跑通主链路、smoke、E2E 与 `/admin`；③ 单机自托管 / CI 只需一个文件（删掉即重置、复制即备份），内存 SQLite 单测毫秒级；④ 本地起 PG 有门槛（Docker 守护进程 / 端口 / 角色 / 连接串），Neon 在国内网络下有延迟与断连风险。
- **为什么线上不继续 SQLite**：Serverless / 免费 Web Service 文件系统不持久、多实例无法共享同一个 db 文件；Neon Postgres 托管备份与连接池，`DATABASE_URL` 一个变量切换；`PG_POOL_MAX` / `DATABASE_SSL` 适配托管环境。
- **明确代价**：每条查询与迁移都要 SQLite / PG 双实现 + 契约对齐；不能依赖任何单库独有特性（JSONB / GIN / SQLite 扩展等）；当前迁移脚本为单版本（`001_v1_0`），多版本化与回滚留 v1.4；PGlite socket 本地联调并发下需 `PG_POOL_MAX=1` 才稳定。
- **验证证据**：`store.test.ts` 同一份 `runContract` 分别在 SQLite 内存库与 PGlite 上执行（CRUD / CAS / 版本号与计划号唯一递增 / 配额 hold-refund / 幂等占位-删除回滚 / reaper / 级联删除）；`pnpm smoke` 20 项在 SQLite 与 Postgres（`pnpm pg:test-server` + `DATABASE_URL`）两端均通过；`pnpm db:migrate` 两端幂等，运行时 `autoSchema: false` 只校验版本。
- **升级 / 重评触发**：本地需要 PG 独有特性或高并发压测 → `docker compose up db` 或 `pg:test-server` 直接走 Postgres（代码无需改）；若未来产品以生产多实例为主、不想维护双驱动 → 可去掉 SQLite 实现只保留 Postgres（本地改 docker-compose，测试用 PGlite / testcontainer），省掉双写与契约对齐成本。

#### 与 Atoms 的取舍对照

| Atoms 的做法（官方可见） | v1.0 的对等物 | 取舍说明 |
|---|---|---|
| 8 角色 AI 团队（Mike / Iris / Emma / Bob / Alex / Sarah / Adrian / David） | Mike / Emma / Bob / Alex / Editor / Healer（6 角色，按需激活） | 只保留构建主链路角色；研究 / 增长角色不在本期主链路 |
| Race Mode：生成前并行 best-of-N + 四类评分 | 生成后 9 项契约校验 + 2.5s 运行时探测 + ≤1 次自愈 | 同一命题（可靠性 / 抽卡成本）的另一种解法：后置确定性兜底更省、可离线复现；代价是没有候选对比 |
| Atoms Cloud：OIDC / 托管 Postgres / 对象存储 / Stripe / 部署 | 单文件 HTML + `localStorage` + `/p/[slug]` + 第二 origin；数据层本地 SQLite / 线上 Neon Postgres 双驱动 | 不造后端空壳；复用托管 Postgres（Neon）解决线上持久化，本地保留 SQLite 零依赖；Cloud Lite 列为 v1.2 P1 |
| Visual Editor：点选元素定向修改 | 对话迭代（整页重写）+ 版本时间线 / 源码 / 回滚 | 精确修改让位于实现成本；版本仍可回滚与 pinned 发布 |
| 21+ 模型 + Atoms Router | 模型注册表 + fast / coder 阶段路由 + Mock 回退 | 默认单模型；env 可切阶段分流；不建多模型市场 |
| 订阅 + Credits 双轨计费、Cloud 钱包 | owner 每日配额 `quotas` + `runs.cost_est` | 不做商业化计费；先把配额与成本口径落库 |
| 发布到独立环境 + 自定义域名 + Security scan | `latest / pinned` + `/p/[slug]` + 第二 origin 沙箱 | 发布是应用内展示；安全边界靠第二 origin + sandbox，不做真实部署流水线 |
| 消息队列 + build task resume + 断线续跑 | 同步 SSE 两段请求 + `active_run_id` fencing + reaper 回收 | 300s 内可完成；队列 / 断点续跑放 v1.2 |

#### 评审可能追问（速答）

- **单文件 HTML 是不是玩具？** 不：它让我们在 27h 内把「校验 → 探测 → 自愈 → 回滚 → 评测」做成确定性闭环并全部可测；换成多文件，时间会先耗在沙箱和构建稳定性上，可信机制反而做不完。
- **为什么不做 Race？** Race 解决「生成前择优」，v1.0 用「生成后兜底」回答同一问题；而且 Race 依赖队列 / 并发 / 取消地基，放到 v1.1。
- **没有后端怎么算应用？** v1.0 的「应用」是可交互、可 `localStorage` 持久化、可发布的前端应用；真实后端与共享数据属于 Atoms Cloud 的价值主张，明确列入 v1.2 Cloud Lite / v2.0 后端生成，不做假后端。
- **300s 够吗？** 审批门拆两段；最坏路径 = 构建 + 1 次静态重试或 1 次自愈；基线端到端 P95 149.2s、构建 P95 84.7s 在预算内，超限切换 Docker Compose 备选或队列。
- **默认单模型为什么还做注册表？** 契约先行：默认零配置可跑（单模型 / Mock），配置 `LLM_MODEL_FAST` 即启用阶段分流，`runs` 记录实际 model / prompt_version，为后续路由与评测留口径。

---

## 6. 里程碑与降级线 〔本期目标〕

T0 = 12-21 18:30（立项定稿）；提交截止 12-23 04:00。工作量估算：P0「必做」约 24h、「争取」约 3h；T0 → M4 结束共 27h，另留约 6.5h 缓冲。

| 里程碑 | 时间窗 | 内容 | 出口 |
|---|---|---|---|
| M0 | 12-21 18:30 – 21:00 | 契约冻结（`src/lib/contracts/` + fixtures）+ ER / SSE + 部署账号 + 评测 prompts | 契约测试通过；账号就绪 |
| M1 | 12-21 21:00 – 12-22 02:30 | 模型决策层 + 状态机 + API 契约硬化（错误信封 / 幂等）+ migration | 单测全绿；E2E：创建→分诊→编辑计划→批准→构建→版本 |
| M2 | 12-22 02:30 – 08:30 | 确定性执行层 + 并发恢复（fencing / reaper / 授权 / 探针） | 坏产物拦截 / 自愈 E2E；发布模式通过 |
| M3 | 12-22 09:00 – 15:00 | 可观测闭环 | `/admin` 可用；eval 报告 + 一轮调优；CI 绿 |
| M4 | 12-22 15:00 – 21:30 | 回归 / 部署 / 交付 | 线上清单全绿；录屏与文档完成 |
| 缓冲 | 12-22 21:30 – 12-23 04:00 | 提前发布、稳定观察与补漏 | 提交截止前线上无 P0/P1 |

**检查点**：12-22 09:00 核对 M2 完成度；低于 70% 不等 M4，直接执行 L2。

**降级预案（按顺序触发，先砍非红线项）**

- **L1（里程碑落后）**：砍 Bob 蓝图（保留 Emma 规格）→ `/admin` 图表细节 → 演示录屏；
- **L2（检查点不达标）**：砍运行时探测（自愈退回用户侧报错触发）→ 默认 `fast` 模式 → 计划仅保留批准 / 编辑 → eval 第二轮对比；
- **L3（M4 结束时仍有 P0 阻断或部署不可用）**：只保红线主链路（创建 → 分诊 → 计划 → 批准 → 构建 → 校验 → 预览 → 迭代 → 发布 latest + runs 基线），其余转交付物与后续路线；
- **红线（不可降级）**：主链路 E2E 通过、线上可访问、`/api/health/ready` ok、runs 有数据、无密钥泄露。

---

## 7. 验收（DoD）〔本期目标〕

### 黄金集测试用例（Golden Set）

固定、版本化、可重复执行的「输入 → 期望行为」用例集，作为提交 / 发版回归门禁；完整用例编号、期望与证据快照见 [golden-test-cases.md](golden-test-cases.md)。

| 层 | 用例载体 | 数量 | 命令 | 覆盖 |
|---|---|---|---|---|
| L1 契约黄金集 | `src/lib/contracts/golden-fixtures.ts` + `golden.test.ts` | 25 | `pnpm golden` / `pnpm test` | Triage / Plan / Blueprint / PlanEdit 解析归一 + 产物 9 项静态校验的 blocker / warning 黄金样例（版本门禁 `GOLDEN_FIXTURES_VERSION=1`） |
| L2 编排黄金场景 | `src/lib/agents/golden.test.ts` | 7 | `pnpm golden` / `pnpm test` | fast 直通、replan、静态重试成功 / 耗尽、自愈熔断保留旧版本、取消 + 配额返还、手动修复闭环 |
| L3 幂等 / 存储契约 | `src/lib/idempotency.test.ts` + `src/lib/store/store.test.ts` | 4 + 2 | `pnpm golden` / `pnpm test` | 幂等占位 / 重放 / 冲突 / 回滚 / 并发；SQLite 与 PGlite 执行同一份仓储契约 |
| L4 HTTP 黄金链路 | `scripts/smoke.mjs` | 21 | `pnpm smoke` | 审批门 / 幂等 / probe / 自愈 / 手动修复 / 发布 / 回滚 / 权限 / 错误信封（SQLite 与 Postgres 两端） |
| L5 浏览器 E2E | `scripts/e2e.mjs` | 22 | `pnpm e2e` | 主链路 + 体验链路 + 再编辑 / diff / 取消 / 移动端 / reduced-motion |
| L6 生成质量活体评测 | `scripts/eval.mjs` + `docs/eval/prompts.json` | 10 | `pnpm eval` | 真实模型可运行率 / 自愈率 / TTFT / 时延 / tokens（与确定性黄金集互补） |

门禁：P0 黄金用例全绿（`typecheck` / `lint` / `format:check` / `pnpm golden` / `pnpm test` / `build` + `pnpm smoke` + `pnpm e2e`）；改动提示词 / 模型另跑 `pnpm eval`（可运行率 ≥ 95%）；真实端点改动跑 `pnpm check:live --edit`。

### 红线（必须满足，否则不发布）

- 主链路 E2E 通过：输入 → 分诊 → 计划（可编辑）→ 批准 → 构建 → 校验 → 预览交互 → 迭代 → 发布；
- 线上可访问（手机流量 + 无痕实测）；`/api/health/ready` 返回 ok；
- typecheck / test / build 全绿；runs 有真实数据；
- 无密钥泄露；无 P0 缺陷。

### 目标 DoD（v1.0 验收）

- **功能**：G1–G4 验收通过；P0「必做」需求全部完成；线上可完成「输入 → 分诊 → 计划（可编辑）→ 批准 → 构建 → 自检 → 预览交互 → 迭代 → 发布（可切换固定版本）→ 线上运维台与评测报告」。
- **质量**：typecheck / test / build / CI 全绿；smoke（mock + live）、E2E（SQLite + Postgres）、live-check、eval 全部通过或产出报告；注入用例（坏产物 / 运行时错误 / 截断 / 外链）按预期拦截或自愈；无 P1 缺陷。
- **交付**：线上 Demo（手机流量 + 无痕实测）；`/admin` 可见真实 runs；README v1.0 / 发布说明 / 演示录屏齐全；无密钥泄露；提前完成发布。

### 加分项（有余力再做）

- P0「争取」项（阶段模型路由、`/admin` 图表细节、`replan` 分支、`live-check` 更新）；
- P1 实验项（NUC-131~137 中可独立开关的一两项）；
- 第 2 轮评测对比，或把评测集从 10 条扩展到 12 条以上。

---

## 8. 性能迭代记录（Before / After）〔本期目标〕

上线后的迭代按「测量 → 定位 → 改动 → 复测」闭环执行。数据全部来自 `runs` 表，`/admin` 与 `scripts/eval.mjs` 读同一份口径。

### 8.1 指标定义

| 指标 | 定义 | 来源 |
|---|---|---|
| 可运行率 | 生成的 HTML 通过契约校验，且运行时探测无 `runtime-error` 的比例 | eval 报告（Playwright） |
| 自愈触发率 / 成功率 | 触发 healing 的版本占比 / healing 后复验通过的比例 | runs（kind=heal） |
| 重试率 | 契约校验失败后触发受控重试的比例 | runs（kind=retry） |
| TTFP | 创建请求 → 计划卡可审阅（`plan_draft`）的时间 | runs.duration_ms（triage + plan） |
| 构建时长 | 批准 → 版本可用（`done` ready）的 P50 / P95 | runs.duration_ms |
| TTFT | 请求发出 → 首个 `delta` 到达（服务端计时） | runs.ttft_ms |
| 单次成本 | 一次初始生成的 `cost_est` 合计 | runs.cost_est |

### 8.2 评测口径与局限

- `scripts/eval.mjs` + `docs/eval/prompts.json`（10 条固定 prompts，覆盖工具类 / 内容类 / 交互类 / 易截断 / 易出运行时错误）；
- 10 条是**回归冒烟集**，不是统计意义上的基准；结论只用于同口径的前后对比，不外推到「整体生成质量」；
- eval 用 Playwright 做运行时探测，线上用客户端隐藏 iframe 探测（第二 origin + bridge）：两者环境不同，线上结论以 runs 为准，eval 用于发版前回归。

### 8.3 调优记录（每轮一行）

| 轮次 | 基线 → 改动 | 改动内容 | 复测结果 | 结论 |
|---|---|---|---|---|
| 首轮基线 | — | 默认提示词 / 单模型 / 当前 max_tokens 与重试策略 | 待 M3 产出 | — |
| 第 1 轮 | 首轮 → 调优后 | 待定（候选：提示词约束 / max_tokens / 路由 / 重试策略） | 待 M3 产出 | — |

> 填表规则：只记能复现的改动；每轮只动 1–2 个变量；没有改善的改动同样记录并回滚。

---

## 9. 后续路线 〔后续〕

| 阶段 | 版本 | 内容 |
|---|---|---|
| 平台能力 | v1.1 | Race Mode（N=2→N=4、四类评分）、Visual Editor、版本 diff |
| | v1.2 | Cloud（OIDC、托管 Postgres、对象存储、预览/生产环境、Stripe）、Credits 计费（套餐 / 日额度 / 结转）、长任务队列与断线续传 |
| | v1.3 | Discover / Remix / 模板、账号与团队协作、自定义域名、GitHub 同步导出 |
| | v1.4 | worker 池、限流/配额迁 Redis、迁移脚本多版本化与回滚（当前为单版本 `scripts/migrate.ts`）、缓存与性能、外部 APM |
| 商业化与增长 | v2.0 | 增长 Agent（Sarah SEO / Adrian Ads / David 数据分析，GA4 / GSC / Ads）、多模态品类、多文件工程 + 真实沙箱 + 生成后端 schema、移动端、协作与支付、异构后端服务 |

P1 未完成项（`NUC-131~137`）自动成为 v1.x 首批需求。

---

## 10. 风险 〔本期目标〕

| 风险 | 应对 |
|---|---|
| 发布窗口紧 | 按降级预案收缩；每个里程碑结束时保持可演示；提前完成发布 |
| 范围膨胀 | 锁定 P0 主链路；P1 一律实验开关、不进默认路径；新需求进 v1.x |
| 模型输出不稳定（截断 / 非 HTML / 外链 / 低质） | 契约 prompt + 校验清单 + 受控重试 + 自愈 + 评测监控 |
| 审批门两段式后状态不一致 / 悬挂 | 状态机单测 + 超时回落 + 刷新恢复轮询 + 线上运维台可见 |
| 运行时探测误报 / 漏报 / 拖慢 | 只认 `runtime-error`、忽略 ResizeObserver；2.5s 窗口；超时视为通过 |
| Serverless 300s 超时 | 审批门拆分请求；最坏路径 = 构建 + 1 次重试/自愈；线上实测 P95，超限切 Docker Compose |
| 配额 / 线上运维台被绕过或泄露 | `/admin` 强制 `ADMIN_TOKEN`；配额按 owner + DB 计数；不记录 prompt 全文与密钥 |
| 双驱动新表不一致 | 共享契约测试全覆盖；`pg:test-server` 全量回归 |
