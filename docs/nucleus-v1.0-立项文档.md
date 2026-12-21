# Nucleus v1.0 · 可信主链路（Golden Path）版本立项文档

| 项 | 内容 |
|---|---|
| 版本 | **v1.0 /「Golden Path」** · 公开体验版（Open Preview）· 专业 Demo 原型 |
| 日期 | 2026-12-21 |
| 负责人 | 赵阳（产品 · 全栈 · 架构 · 交付）· AI 结对：Claude Code |
| 代码仓库 | `github.com/ryanzhao-zy/atoms-demo` |
| 依据 | [atoms-product-research.md](atoms-product-research.md)（Atoms 产品调研）· [agent-architecture.md](agent-architecture.md)（Agent 架构方案）· [ADR-001](adr/ADR-001-agent-design-pattern.md)（设计模式）· [ADR-002](adr/ADR-002-agent-progressive-delivery-contracts.md)（契约与渐进交付） |

---

## 速览 · 给评审的一页

**一句话**：Nucleus 是一个 Atoms 风格的 AI 应用生成原型；v1.0「Golden Path」把主链路从「能生成」推进到「**可信交付**」——模型负责决策，工程负责确定性执行，观测负责上线后的迭代。

**状态图例**：〔已交付〕v0.9 基线，已实现并经测试 / 实测验证 · 〔本期目标〕v1.0 交付范围，通过 §7 DoD 后转为已交付 · 〔后续〕v1.x / v2.0 路线。产品体验与前端架构两维由本期补充，本稿先略。

| 要点 | 内容 |
|---|---|
| 为什么做 | Atoms 的 0→1 分三段：可信主链路 → 平台能力 → 商业化与增长。v1.0 只做第一段：让每一步可解释、可恢复、可度量。 |
| 怎么做 | 受约束的多 Agent（Mike 分诊 / Emma 规划 / Bob 蓝图 / Alex 构建 / Healer 修复 / editor 迭代）+ 自研轻量 Orchestrator + 5 个确定性工具 + 单文件 HTML + 同步 SSE + 双驱动存储 + 客户端隐藏 iframe 探测。 |
| 本期交付 | G1 主链路（含审批门与 latest / pinned 发布）· G2 角色化编排与结构化契约 · G3 契约校验、运行时探测、自愈熔断、护栏与 API 硬化 · G4 runs → `/admin` → eval → 调优反哺。 |
| 怎么验证 | 红线 / 目标 DoD / 加分项分层（§7）；SLO 可量化（§2）；eval before / after 记录（§8）。 |
| 个人贡献边界 | 见下方。 |

### 五维映射（对岗位要求的自证路径）

| 维度 | 本项目对应 | 文档位置 | 可验证证据 |
|---|---|---|---|
| 产品体验 | 角色化 AI 团队分工、可编辑计划卡与审批门、流式构建、隔离预览、发布 latest / pinned、`/admin` 线上运维台 | 本期补充（产品体验专节） | 待补：E2E 截图、2 分钟演示录屏 |
| 前后端实现（前端架构） | 三栏工作台与版本时间线、SSE 消费状态机、第二 origin 预览沙箱、bridge 探测握手 | 本期补充（前端架构专节） | 待补：E2E 用例、组件与状态边界说明 |
| 后端实现 | 7 状态机 + CAS fencing、幂等键 + 响应重放、统一错误信封、配额 hold / 返还、产物契约校验、探测 → 自愈闭环 | §2 G2–G3、§5（状态机 / 数据模型 / 兜底矩阵）、§7 | 单测与契约测试、smoke、E2E（SQLite + Postgres）、runs 记录 |
| 系统架构 | 受约束多 Agent + 自研 Orchestrator；模型注册表与阶段路由；契约冻结（只加不改）；选型候选与换框架触发条件 | §1、§2、§5、ADR-001、ADR-002、[agent-architecture.md](agent-architecture.md) | ADR、契约测试、选型表 |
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
| 状态与存储 | SQLite；PostgreSQL；双驱动 `Store` | **双驱动**：本地 SQLite 零依赖，线上 `DATABASE_URL` 切 Postgres；同一份契约测试；新增 `plans` / `runs` / `quotas` |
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

- **状态机与唯一写者**：`planning → awaiting_approval → building → verifying → healing → ready / error`，出口收敛；每次用户动作分配 `runId`（fencing token，与 `runs` 表的关系见 §5「数据模型变更」），迁移 CAS 匹配 `status + active_run_id`（rowcount=1 才生效），run 终态无出边，非法转移 409；非终态超 10 分钟由 reaper 置 `error(INTERRUPTED)`；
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

### 数据模型变更（〔本期目标〕）

| 表 / 字段 | 关键字段 |
|---|---|
| `plans`（新增） | id, project_id, version, status(`draft`/`approved`/`edited`/`superseded`/`expired`), content_json, edited_by_user, created_at, approved_at, expires_at |
| `runs`（新增） | id, project_id, run_id, kind(`triage`/`plan`/`build`/`edit`/`heal`/`validate`/`probe`/`retry`), agent, tool, status, model, prompt_version, prompt_tokens, completion_tokens, cost_est, duration_ms, ttft_ms, error_code, meta_json, created_at |
| `idempotency_keys`（新增） | owner, key, endpoint, request_hash, resource_id, response_status, response_body, created_at；`UNIQUE(owner, key)` |
| `quotas`（新增） | owner, day, used, limit, updated_at（准入 hold → 失败/取消/中断按 run 终态 CAS 返还一次） |
| `projects`（新增列） | `active_run_id`（fencing token）, `publish_mode`(`latest`/`pinned`), `published_version_id`, `status` 7 状态 |

**runId 约定**：`runId` 是每次用户动作（创建 / 批准 / 迭代 / 重试 / 手动修复）由 orchestrator 分配的唯一令牌，同时写入 `projects.active_run_id` 作为 fencing token；`runs` 表每行是一个步骤（step：一次 LLM 调用、一次校验、一次探测或一次重试），`runs.run_id` 指向所属 run——一个 run 对应 N 行 runs，`runs.id` 只是步骤主键。索引建议：`runs(run_id)`、`runs(project_id, created_at)`、`runs(kind, created_at)`、`plans(project_id, version)`。

新表/列在 SQLite 与 Postgres 双驱动同步实现，纳入 `store.test.ts` 共享契约；变更经 `scripts/migrate.ts`（`pnpm db:migrate`）显式执行（`schema_migrations` 版本表，expand/contract，只增不删）；**生产不自动建表 / 改 schema**，启动只校验版本。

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

1. **本期只做可信主链路**：平台能力后置，先让每一步可解释、可恢复、可度量。
2. **后端继续 TS/Node**：同语言共享类型、迭代最快；`Store` / `LLMProvider` / `Pipeline` 已接口化，后续可拆 Go/Python worker。
3. **确定性在判定与边界，模型在修复**：harness 决定何时校验 / 探测、是否通过、何时熔断；改什么、怎么修由模型决定（回灌 `VerifyReport` 后由 Alex / Healer 决策，次数封顶）。
4. **审批门默认开启，保留 fast**：默认由人确认关键节点（计划），同时保留一步直达的效率路径。
5. **契约校验优先拦截「不可运行」**：外链/截断/缺脚本拦截重试；TODO/控件偏少只记 warning。
6. **可观测内建为表（runs）**：`/admin` 与 eval 读同一份数据，口径一致。
7. **本期不做评分（Judge / 相似度）**：质量判定只用确定性信号，成本低、可复现、可单测。
8. **服务端可靠性按「不改架构即可落地」裁剪**：v1.0 落地单一事实源、CAS + fencing 唯一写者、幂等键 + 唯一约束 + 响应重放、统一错误信封 + 失败矩阵、reaper 回收、显式迁移、对象级授权、liveness/readiness；队列 / 租约心跳、分布式限流、账本对账、灰度分桶、外部 APM 留 v1.2–v1.4。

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
