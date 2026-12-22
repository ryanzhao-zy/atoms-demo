# Nucleus v1.0 · 可信主链路（Golden Path）

> Atoms 风格 AI 应用生成原型：一句话想法 → Mike 分诊 → Emma/Bob 计划 → **人工确认计划** → Alex 构建 → 确定性校验 + 运行时探测 → 失败自愈 → 预览 / 迭代 / 回滚 → 发布 → 可观测闭环。
>
> 版本目标与契约见 [docs/nucleus-v1.0-立项文档.md](docs/nucleus-v1.0-立项文档.md)、[docs/agent-architecture.md](docs/agent-architecture.md)、[docs/adr/](docs/adr/)。

**在线 Demo**：<https://nucleus-atoms-demo.onrender.com>（Render 免费版 · Singapore · Neon Postgres；当前 `llm=mock`，15 分钟无访问会休眠，首次访问需等 30–60s 唤醒）

## 定位与关键取舍

Nucleus v1.0 不是 Atoms 的功能平替，而是「AI 应用生成可信交付链路」的**垂直切片**：Atoms 用广度（Race / Cloud / Visual Editor / 增长 Agent）覆盖从想法到上线运营；v1.0 只保留能证明「每一步可解释、可恢复、可度量」的最小闭环。

| 决策点 | 本期选择 | 主动放弃的代价 | 升级触发 |
|---|---|---|---|
| 生成物 | 单文件 HTML（可抽取 / 校验 / 快照 / 沙箱渲染） | 无真实后端与共享数据；复杂多页面工程做不了；迭代整页重写 | 真实 DB / 登录 / 支付 / 多文件工程成为主需求 → v2.0 多文件 + 真实沙箱 |
| 可靠性 | 生成后 9 项确定性校验 + 2.5s 运行时探测 + 自愈 ≤1 次/版本 | 无多候选择优（Race）；首轮质量依赖单模型 | 通过率不达标 / 并发取消基建就绪 → v1.1 Race-lite |
| 执行模型 | 同步 SSE + 审批门两段请求 + CAS fencing + reaper | 无任务队列 / 断线续传；单请求需在 300s 内 | 长任务或断线恢复成为刚需 → v1.2 jobs + worker + SSE 订阅 |
| 探测 | 客户端隐藏 iframe（第二 origin + bridge） | 依赖工作台在线；2.5s 窗口只认 runtime-error | 需要离线 / 无头保证 → 服务端 Playwright 补充 |
| 平台能力 | 可信主链路 + 商业化 Phase 1（积分钱包 / 账本 / Mock 充值） | 无账号体系与 Atoms Cloud 后端托管；支付为 Mock（充值码 = `ADMIN_TOKEN`），真实 Stripe 收款留 Phase 2；发布为应用内 `/p/[slug]` 展示 | 接入真实支付 / 订阅 / 发票（Phase 2）；主链路 DoD 通过后按 v1.1–v2.0 逐项补前置地基 |
| 存储 | 本地默认 SQLite（`node:sqlite`，零依赖 / 可离线）；线上 `DATABASE_URL` 切 Postgres（`pg` Pool，Neon）；同一 `Store` 接口 + 共享契约测试（PGlite 真实 PG 引擎跑同一套断言） | 每条查询 / 迁移双实现 + 契约对齐；不能依赖单库独有特性（JSONB / GIN 等） | 本地需 PG 特性 / 压测 → `docker compose` 或 `pnpm pg:test-server` 走 PG；多实例 / Serverless 线上只用 Postgres |

完整决策记录（备选方案 / 代价 / 验证证据 / 升级触发 / 与 Atoms 逐项对照 / 评审追问速答）见 [立项文档 §5 关键取舍](docs/nucleus-v1.0-立项文档.md)；库表设计（13 表 ER / 字段 / 索引 / 跨驱动类型映射 / 迁移纪律）见 [立项文档 §5 数据模型与库表设计](docs/nucleus-v1.0-立项文档.md)；竞品与 Atoms 拆解见 [docs/atoms-competitive-research.md](docs/atoms-competitive-research.md)。

## 截图

> 来自真实 `qwen3.8-flash`（live）运行：工作台为「极简分类待办」（初始生成 → 迭代改绿色主题 → 运行时错误自愈，共 3 个版本）；调试工具台的一次真实试跑 50.4s / 739+6,472 tokens / 契约校验通过。

| 首页：一句话需求 + 灵感 Gallery | 工作台：方案 / 对话 / 版本时间线 / 实时预览 |
|---|---|
| ![首页](docs/screenshots/01-home.png) | ![工作台](docs/screenshots/02-workspace.png) |
| **线上运维台 `/admin`**：runs 成功率、P50 / P95 / P99、TTFT、成本、失败 Top | **调试工具台 `/debug`**：按角色预览 system / user 上下文（字符数、≈tokens、请求体 JSON） |
| ![线上运维台](docs/screenshots/03-ops.png) | ![调试工具台 · 上下文预览](docs/screenshots/04-debug-context.png) |
| **调试工具台**：真实试跑 → 原始输出 + 解析 / 9 项契约校验 + usage / TTFT | **发布页 `/p/[slug]`**：`latest` / `pinned` 公开访问 |
| ![调试工具台 · 试跑结果](docs/screenshots/05-debug-run.png) | ![发布页](docs/screenshots/06-published.png) |

## v1.0 已实现

- **受约束的多 Agent 团队**：`mike`（分诊/组队）→ `emma`（计划）→ `bob`（复杂需求蓝图）→ `alex`（工程）→ `healer`（修复）、`editor`（迭代）；每个 Agent 内部 `Plan → Act → Observe → Repair`，模型决定写什么/怎么修，harness 决定流程、通过判定与次数上限。
- **计划审批门（Human-in-the-Loop）**：默认 `review`（计划可编辑 / 重新规划 / 批准后构建），支持 `fast` 一步直达；计划版本化（`plans`）。
- **确定性执行**：状态机 `planning → awaiting_approval → building → verifying → healing → ready / error`；CAS + `active_run_id` fencing；产物契约校验（9 项 + 截断检测）失败回灌模型修复 ≤1 次；客户端运行时探测（隐藏 iframe + bridge 2.5s）→ 失败触发 Healer 自愈（每版本 ≤1 次熔断）→ 复验。
- **发布模式**：`latest`（始终最新）/ `pinned`（固定版本）；`/p/[slug]` 公开访问；版本时间线可预览、回滚。
- **服务端可靠性基线**：统一错误信封 `{code, message, retryable, traceId}`；`Idempotency-Key` + 唯一约束 + 响应重放；对象级授权（写接口校验 owner，跨 owner 404）；配额准入 hold → 失败/取消/中断按 runId 返还；reaper 回收非终态超时（`INTERRUPTED`）与过期计划（`CONFIRM_EXPIRED`）；`/api/health/live` + `/api/health/ready`；显式迁移（生产不自动建表）。
- **可观测闭环**：`runs` 记录每次 LLM / 工具调用（agent、tool、model、prompt_version、tokens、cost_est、duration、ttft、error_code）；`/admin` 线上运维台（`ADMIN_TOKEN`，成功率、P50/P95/P99、TTFT、成本、失败 Top）；`pnpm eval` 评测 harness（10 prompts + 真实浏览器探测，报告落 `docs/eval/`）。
- **调试工具台（`/debug`）**：面向产研的上下文调试——两种视图：**Trace 调试**（输入 `traceId` = `runId`，从一次用户动作一路查看 span 瀑布 / 耗时 / tokens / 关联产物 / 重建上下文，并一键带入试跑；失败卡片与 `/admin` runId 均可直达）+ **模板调试**（按角色 Mike / Emma / Bob / Alex / Editor / Healer 预览将发给模型的 system / user 上下文，可临时覆盖 system / user 与 `max_tokens` 后真实试跑一次，查看原始输出、解析结果与 9 项契约校验）；不写 runs、不计配额，`ADMIN_TOKEN` 保护。
- **Web 性能调试**（参考 ai3d-lab-demo 的 LabDebugConsole / debugBus；代码标识沿用 `PerfConsole` / `src/lib/perf` / `?perf=1` / `NEXT_PUBLIC_NUCLEUS_PERF`）：全局右下角「Web 性能」浮窗——快捷键 `Ctrl/⌘+Shift+D` 开关，`?perf=1`（或 `?perf=events`）直达；支持浮窗 / 停靠右侧 / 收起 / 拖拽 / 缩放，布局持久化。**性能** Tab：rAF 实时帧率与帧间隔分位、60fps 预算、主线程心跳（250ms 定时器延迟）、长任务、Core Web Vitals（LCP / CLS / INP≈ / FCP / TTFB）、资源慢表、JS heap / DOM 节点、原始采样复制，以及**可见预览 iframe（生成的应用本身）**经 postMessage 上报的帧率 / 长任务 / 运行错误 / load / DOM 等指标。**事件** Tab：黑匣子事件总线（nav / frame / longtask / slow-interaction / fetch / SSE stream / runtime & console error / preview），一键复制事故包 / 摘要 / 原始 JSON、下载与导入回放。**帮助** Tab：30 秒上手 + 按现象找 Tab + 口径说明。开发环境默认开启；生产构建默认关闭，`NEXT_PUBLIC_NUCLEUS_PERF=1` 时开启（仅此时为可见预览 iframe 追加 `perf=1` 注入性能探针，查看源码 / 下载 / 隐藏探测 iframe 不受影响）。
- **Agent 体验层**（产品体验 × 前端架构，参考 `snapmaker-lab-web` 的 agent-v2 交互，设计见 [docs/nucleus-v1.0-产品体验与前端架构设计.md](docs/nucleus-v1.0-产品体验与前端架构设计.md)）：首页提交后原地 **LaunchSequence**（分诊角色卡 + 阶段轨道 + 迷你计划卡，不展示 raw HTML）再进入工作台；工作台 **StageRail** 步骤胶囊（286×44 / 可展开时间线 / 完成后 5s 自动收起）、**PlanCard 2.0**（阅读 / 编辑 / 批准收据 / 过期态，保留「待你确认」「保存修改并生成」等 E2E 文本契约）、**BuildSketch** 施工素描（里程碑块 + 真实行数 / 字节 / 控件数遥测，原始输出默认收进 disclosure）、**ProbeHud** 运行时自检雷达（按真实 `windowMs` 倒计时）、**HealCard** 自愈叙事（修复中 → 重新自检 → 已修复 / 熔断）、**PreviewFrame** 新版本揭晓遮罩 + 桌面 / 手机平滑过渡、**Toast** 全局反馈 + 发布成功轻量一次性粒子（`reduced-motion` / 低端设备 / 后台标签页不渲染）、2D Canvas **星尘**氛围、Agent 头像 / Nucleus Core 思考标识；动效 CSS-first（不引动画库，`prefers-reduced-motion` 全量降级）；`src/lib/view/*` 纯函数视图层（workspace reducer / StageRail 推导 / BuildSketch / PlanCard / 文案与 Agent 元数据）。
- **Agent 体验层 P1（2026-12-22）**：建议条完整版（快速修改填充 + 「对比上一版本」+「发布应用」，可关闭）、版本对比 / Healer 修复明细弹窗（`VersionCompareModal`：修复前问题 + 行级 LCS diff + 自动滚到首处差异）、消息 hover 操作（用户消息再编辑 / 复制；结果卡复制 / 失败时重试上一次修改）、发布弹层分享卡（缩略 iframe / 标题 / `/p/slug`）与复制反馈动画、版本胶片 hover 缩略预览浮窗、移动端「协作 / 预览」双视图切换 + 版本抽屉（bottom sheet，safe-area 适配）、View Transitions API 渐进增强（`navigateWithTransition`，不支持 / reduced-motion 回退 CSS）、计划卡功能行增删 + 蓝图三栏 mini 视图（页面 / 数据 / 交互）、AbortSignal 全链路取消（含 2.5s 客户端探测等待；取消中转圈 + 取消 toast 含配额返还提示）。

## 快速开始

要求：Node ≥ 24、pnpm 9。

```bash
pnpm install
pnpm db:migrate                 # 显式迁移（SQLite ./data/app.db 或 DATABASE_URL 指向的 Postgres）
pnpm dev                        # http://localhost:3000
```

- 不填 `LLM_API_KEY` → 自动 Mock 模式；在 `.env.local` 填入 `LLM_PROVIDER=openai / LLM_BASE_URL / LLM_API_KEY / LLM_MODEL` 后重启即切真实模型（DeepSeek / 百炼 Qwen / 任意 OpenAI 兼容端点；`LLM_MODEL_FAST` 可选，用于 triage/plan）。
- `/admin`（线上运维台）与 `/debug`（调试工具台）需 `ADMIN_TOKEN`（`.env.local`），两页共用同一会话内的 token；每日生成配额 `DAILY_GENERATION_QUOTA`（默认 20）。
- 长动作（planning / build / edit / probe / heal）走持久化任务队列：默认 Web 进程内联 worker 自动消费；分离部署可设 `INLINE_WORKER_DISABLED=1` 后另起 `pnpm worker`（多副本安全，见 [ADR-003](docs/adr/ADR-003-infrastructure-hardening.md)）。
- **商业化 Phase 1（积分计费）**：新 owner 初始余额为 **0**，余额不足（含 0）时调用 Agent 返回 `402 INSUFFICIENT_CREDITS`；访问 `/billing` 选择套餐并输入充值码（= 服务端 `ADMIN_TOKEN`）完成 Mock 充值后即可使用；每次运行先冻结预估积分，结束按实际 token 用量结算并退回多余积分（失败/取消/中断全额退回）。详见 [ADR-004](docs/adr/ADR-004-credits-billing.md)。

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
| `GET /api/projects/:id/events` | SSE 断线续传 / 回放：`Last-Event-ID` 或 `?after=<eventId>` 续传、`?run=<runId>` 从该 run 首条事件回放；帧带 `id:` + `data:`；事件持久化在 `run_events`（保留 7 天） |
| `POST /api/projects/:id/cancel` `{runId?}` | 显式取消当前运行（与断流解耦）：worker abort → `error(CANCELLED)` / `done` + 配额/积分冻结返还 / 保留旧版本 |
| `GET /api/billing/summary` | 当前 owner 积分余额、充值套餐、积分流水（最近 50 条） |
| `POST /api/billing/recharge` `{code, packageId}` | Phase 1 Mock 充值：校验 `code === ADMIN_TOKEN`（充值码不落库）；成功写 `recharge` 流水并入账；错误码 401 / 限流 429 |
| `GET /api/versions/:id/raw?bridge=1\|0&perf=1\|0` | 版本 HTML（预览 / 源码 / 下载）；`perf=1` 额外汇入性能探针（仅 Web 性能调试可用时由可见预览 iframe 携带）；不可变版本走进程内缓存 + `ETag`/304 |
| `GET /api/admin/runs` | 线上运维台数据（`x-admin-token`） |
| `GET /api/debug/meta` | 调试工具台元数据：角色目录 + 当前模型 / max_tokens、评测集、示例输入（`x-admin-token`） |
| `GET /api/debug/trace/[runId]` | Trace 调试：按 traceId（= 一次用户动作的 runId）返回链路摘要 + span 列表 + 关联版本 + 按记录引用重建的试跑输入（`x-admin-token`） |
| `POST /api/debug/context` `{agent, prompt, plan?, currentHtml?, instruction?, errorMessage?}` | 按角色装配上下文（system / user），不调用模型（`x-admin-token`） |
| `POST /api/debug/run` 同上 + `systemOverride? / userOverride? / maxOutputTokens?` | 真实试跑一次：返回原始输出、解析结果 / 契约校验、tokens、TTFT、耗时；不写 runs、不计配额（`x-admin-token`） |
| `GET /api/health/live` · `/api/health/ready` · `/api/health` | 存活 / 就绪 / 兼容别名 |

SSE 事件为封套 `{v:1, ts, type, …}`：`project` `stage` `triage` `plan_draft` `plan_approved` `delta` `verify` `probe_request` `heal` `version` `error` `done`（契约见 ADR-002）；帧格式 `id: <eventId>\ndata: <json>\n\n`，断线后可用 `Last-Event-ID` 续传（见 ADR-003）。

## 基础设施（ADR-003，2026-12-22 提前落地）

| 能力 | 实现 | 边界 / 配置 |
|---|---|---|
| 任务队列 + worker | `jobs` 表（`claimJob` 原子领取 + 租约/心跳 + `cancel_requested` + 重试 ≤ `maxAttempts`）；Web 内联 worker / `pnpm worker` 独立进程；路由入队并订阅事件流 | 至少一次语义（租约过期可重领，状态迁移仍由 `active_run_id` CAS fencing）；Serverless 长任务建议常驻容器或独立 worker；`WORKER_*` / `INLINE_WORKER_DISABLED` |
| SSE 断线续传 | `run_events` 持久化事件 + `GET /api/projects/:id/events`（`Last-Event-ID`/`after`/`run`）+ 客户端 `streamProjectEvents` 自动续传；断流只停订阅，`/cancel` 才取消 | 事件保留 `SSE_EVENT_RETENTION_MS`（默认 7 天，reaper 清理）；`SSE_HEARTBEAT_MS` / `SSE_MAX_DURATION_MS` |
| DB 限流 | `rate_limits` 表固定窗口原子计数（每 IP 每小时 + 全站 UTC 自然日），`Retry-After` 按窗口剩余计算 | 多实例一致；Redis 替换边界 = `Store.hitRateLimit`；`RATE_LIMIT_*` |
| 外部 APM | 零依赖 OTLP/HTTP JSON 导出（`APM_OTLP_ENDPOINT`，未配置 no-op）：`job.execute` / `llm.chat` / `tool.*` spans，`traceId = runId` | fire-and-forget + 超时，不阻塞主链路；只导出摘要与运行元数据，不含 prompt 全文 |
| 缓存 + 读副本 | 不可变版本 HTML 进程内 TTL/LRU 缓存 + `ETag`/304；可选 `DATABASE_READ_URL` 只读副本仅用于 `/api/admin/runs` 报表与 Gallery 种子列表（异常回退主库） | 权威状态（项目/计划/版本元数据、授权、配额、队列、事件）绝不缓存、不走副本；`CACHE_*` / `DATABASE_READ_URL` / `PG_READ_POOL_MAX` |

详见 [docs/adr/ADR-003-infrastructure-hardening.md](docs/adr/ADR-003-infrastructure-hardening.md)。

## 商业化 Phase 1（ADR-004，2026-12-22 落地）

| 能力 | 实现 | 边界 / 配置 |
|---|---|---|
| 钱包与账本 | `wallets`（余额）+ `credit_ledger`（`recharge / hold / settle / refund` 流水，`UNIQUE(owner,type,ref_id)` 幂等）；`MIGRATION_VERSION='003_billing'` | 新 owner 余额 0；权威余额走 DB，双驱动同一契约测试 |
| 计费准入 | 余额不足（含 0）→ **402 `INSUFFICIENT_CREDITS`**（`POST /projects`、`/plan`、`/messages`、`/heal`、`/probe` 兜底）；种子项目跳过 | 与每日次数配额并存；幂等重放/准入失败不重复扣费 |
| 冻结 → 结算 / 退回 | 进入 run 前按动作冻结 hold（规划 8 / fast 32 / 构建 24 / 迭代 16 / 修复 16，env 可调）；成功收口按 `runs` 实际 tokens 结算（`ceil(tokens/CREDIT_TOKEN_UNIT)`，上限 hold）退回差额；失败 / 取消 / 中断 / 熔断全额退回；`done(verifying)` 保留 hold 等 probe 收口；reaper 回收超时同步退款 | `CREDIT_TOKEN_UNIT`、`CREDIT_HOLD_*`；按 `runId` 幂等，hold 封顶不产生负余额 |
| 充值（Mock） | `/billing` 页面 + `GET /api/billing/summary` / `POST /api/billing/recharge`；充值码 = `ADMIN_TOKEN`（`timingSafeEqual`）；套餐 100 / 500 / 1200 积分；每 IP 每小时充值尝试限流 | Mock 支付不产生真实扣款；充值码不落库/不回显；Phase 2 用 Stripe Checkout + Webhook 适配同一 `PaymentProvider` 接口 |

详见 [docs/adr/ADR-004-credits-billing.md](docs/adr/ADR-004-credits-billing.md)。

## 验证

| 检查 | 结果 |
|---|---|
| `pnpm typecheck` / `pnpm build` | ✅ |
| Lint / 格式 `pnpm lint` / `pnpm format:check` | ✅ ESLint（Next `core-web-vitals` + TypeScript + React Hooks；`react-hooks/set-state-in-effect` 暂留 warning）+ Prettier（单引号 / 120 列 / LF） |
| 黄金集 `pnpm golden` | ✅ 36 项（确定性、无需服务）：契约 fixtures 25（Triage / Plan / Blueprint / PlanEdit 解析归一 + 9 项静态校验 blocker / warning 黄金样例）+ 编排场景 7（fast / replan / 静态重试 / 自愈熔断 / 取消返还 / 手动修复 / 重试耗尽）+ 幂等 4；完整用例表见 [docs/golden-test-cases.md](docs/golden-test-cases.md) |
| 单元测试 `pnpm test` | ✅ 129 项（含黄金集 36 项 + 基础设施单测 10 项 + 商业化计费 6 项）：契约解析兜底、静态校验规则、SQLite + Postgres（PGlite）仓储契约（plans / runs / quotas / idempotency / CAS / reaper）、orchestrator（审批门 / 校验重试 / 自愈 / 熔断 / 失败返还）、调试工具台（上下文装配与 prompt 单一事实源一致 / 计划校验 / 试跑解析 / trace 聚合·span 产物关联·重建上下文与版本不一致标记）、Web 性能调试（帧率/长任务/资源/Vitals 统计、事件总线环与导入导出、事故包摘要、预览探针注入）、Agent 体验层（workspace reducer 事件归约与取消 / StageRail 步骤推导 / BuildSketch 里程碑与遥测 / PlanCard 草稿与功能行 / 错误文案与 Agent 元数据 / 行级 diff 与版本对比基线 / 建议条） |
| HTTP 冒烟 `pnpm smoke` | ✅ 24 项（mock，SQLite；Postgres 后端（PGlite，`PG_POOL_MAX=1`）同样 24 项通过；含手动修复闭环、SSE 事件回放、计费准入 402 与充值码校验） |
| 浏览器 E2E `pnpm e2e` | ✅ 23 项（新增 /billing 余额 0 → 错误充值码 → 充值到账与流水）：计划编辑批准 → 构建 → 客户端探测 → ready → 体验链路（LaunchSequence / PlanCard / StageRail / BuildSketch / ProbeHud / 预览揭晓）→ 沙箱/交互 → 刷新持久化 → 注入 bug → 探测 → 自愈 → 自愈叙事（HealCard）→ 回滚 → 发布 pinned / 发布 toast → 源码 → `/admin` → 移动端（协作 / 预览切换 + 版本抽屉）→ reduced-motion；P1 覆盖消息再编辑 / Heal 修复明细 / 版本对比 / 版本胶片 hover 预览 / 取消链路（AbortSignal + toast）/ 分享卡与复制反馈 |
| 真实模型 `pnpm check:live --edit` | ✅ `qwen3.8-flash`：规划 3.2s（分诊 + 计划）；构建 45.0s / 6,417 tokens / 436 行 HTML；迭代 44.0s |
| 评测 `pnpm eval`（live，10 prompts） | ✅ 可运行率 **10/10**；自愈触发 1 次且成功；TTFT P50 611ms；构建 P50 55.2s；吞吐 94,301 tokens（[基线报告](docs/eval/report-2026-12-21-live-baseline.md)）。调优（自检清单 + Healer 全局修复规则）后复测 dashboard/todo/ledger 3/3 一次通过，dashboard 不再触发自愈（[对比](docs/eval/report-2026-12-21-live-baseline.md#调优对比nuc-1242026-12-21)） |

> 黄金集（Golden Set）用例表、分层与发版门禁见 [docs/golden-test-cases.md](docs/golden-test-cases.md)；`pnpm golden` 为 L1–L3 确定性门禁（无网络、无需起服务），与 `eval` 活体评测互补。

## 评测

```bash
node scripts/eval.mjs                      # 全量 10 条（docs/eval/prompts.json）→ docs/eval/report-<date>.md
node scripts/eval.mjs --only dashboard     # 抽测
node scripts/eval.mjs --limit 3            # 前 N 条
```

评测流程：`mode=fast` 创建 → 构建 → **Playwright 真实浏览器加载产物 2.5s 采集 pageerror** → `POST /probe` → 有错则 Healer 自愈 → 复验 → ready；汇总「可运行率 / 静态重试率 / 自愈触发与成功率 / 端到端与构建 P50·P95 / TTFT / tokens / 成本估算」。
基线报告：[docs/eval/report-2026-12-21-live-baseline.md](docs/eval/report-2026-12-21-live-baseline.md)（含 NUC-124 调优对比）；调优复测：[docs/eval/report-2026-12-21-live-tuned.md](docs/eval/report-2026-12-21-live-tuned.md)。

## 部署与 CI

### 线上部署现状（Render + Neon）

| 项 | 值 |
|---|---|
| 线上地址 | <https://nucleus-atoms-demo.onrender.com>（Render Web Service · Blueprint [`render.yaml`](render.yaml) · Singapore · free 计划 · `main` 推送自动部署） |
| 数据库 | Neon Postgres（`DATABASE_URL`；`DATABASE_SSL=no-verify`；`PG_POOL_MAX=2`）；每次启动先跑 `scripts/migrate.ts` 显式迁移（幂等） |
| 构建 / 启动 | 构建 `npx --yes pnpm@9.15.4 install --frozen-lockfile && npx --yes pnpm@9.15.4 build`（Render 全局 `node_modules` 只读）；启动 `node scripts/migrate.ts && ./node_modules/.bin/next start -H 0.0.0.0 -p $PORT` |
| 健康检查 | `healthCheckPath: /api/health/ready`（另有 `/api/health/live`、`/api/health`） |
| 环境变量 | `render.yaml` 已给默认值：`LLM_BASE_URL`（百炼兼容端点）、`LLM_MODEL=qwen3.8-flash`、`LLM_ENABLE_THINKING=false`、`LLM_MAX_OUTPUT_TOKENS=16384`、`ALLOW_SEED=1`、`DAILY_GENERATION_QUOTA=20`；`DATABASE_URL`、`ADMIN_TOKEN`、`LLM_API_KEY` 标 `sync: false`，在 Render 控制台填写 |
| 核验（2026-12-21） | `/api/health` → `{ok:true, db:"postgres", llm:{mode:"mock"}}`；`/`、`/admin`、`/debug` 与 3 个种子发布页 `/p/*` 均 200；`/api/admin/runs`、`/api/debug/meta` 无 token 返回 401 |

**线上现状的限制与待办**

- **LLM 为 Mock**：Render 未填自有 `LLM_API_KEY`；在控制台补上后自动切 live（同一 OpenAI 兼容端点），并重跑种子：`BASE_URL=https://nucleus-atoms-demo.onrender.com pnpm seed --force`。
- **预览为同源**：`NEXT_PUBLIC_PREVIEW_ORIGIN` 为空 → iframe 预览退化为同源（隔离弱化）；配好第二域名（自定义域或第二个 service）重新部署即恢复跨 origin 隔离。
- **免费版休眠**：15 分钟无访问即休眠，首次请求冷启动 30–60s（可加 uptime 探活）；实例无持久磁盘，状态都在 Neon。
- **交付收尾**：手机流量 + 无痕实测、2 分钟演示录屏、发布说明待补。

### 备选方案 A：Docker（单机 / 自托管）

```bash
# SQLite + 持久卷（零外部依赖）；启动时显式执行迁移 scripts/migrate.ts
docker build -t nucleus --build-arg NEXT_PUBLIC_PREVIEW_ORIGIN=https://preview.example.com .
docker run -d -p 3000:3000 -v nucleus-data:/app/data \
  -e LLM_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1 \
  -e LLM_API_KEY=... -e LLM_MODEL=qwen3.8-flash -e LLM_ENABLE_THINKING=false \
  -e LLM_MAX_OUTPUT_TOKENS=16384 -e ADMIN_TOKEN=... -e ALLOW_SEED=1 nucleus

# 或 app + Postgres
LLM_API_KEY=... NEXT_PUBLIC_PREVIEW_ORIGIN=https://preview.example.com docker compose up -d --build
```

- 自托管时「第二 origin」可用同服务器的另一个域名/端口（`NEXT_PUBLIC_PREVIEW_ORIGIN` 是构建期 build arg）。
- 已用本地等价物验证：生产构建 → `node scripts/migrate.ts` → `next start`（health / home / API 200）。

### 备选方案 B：Vercel + Neon

1. Neon 建库，复制 **pooled** 连接串；本地执行迁移：`DATABASE_URL=<pooled> pnpm db:migrate`。
2. Vercel 导入 GitHub 仓库（Framework: Next.js），配置环境变量：`DATABASE_URL`、`LLM_BASE_URL / LLM_API_KEY / LLM_MODEL / LLM_ENABLE_THINKING / LLM_MAX_OUTPUT_TOKENS`、`NEXT_PUBLIC_PREVIEW_ORIGIN`（第二域名，构建期内联）、`ADMIN_TOKEN`、`PG_POOL_MAX=2`、`ALLOW_SEED=1`、`DAILY_GENERATION_QUOTA`。
3. 部署后访问 `/api/health/ready` 确认 `db=postgres, llm.mode=live`；`BASE_URL=https://<domain> pnpm seed` 生成种子 Gallery；手机流量 + 无痕窗口走一遍主链路。

> Vercel 注册当时被风控拦截，实际改走 Render（见上「线上部署现状」）；本方案保留为备选。

### CI

`.github/workflows/ci.yml`：push / PR → `pnpm install` → `pnpm db:migrate` → `typecheck` → `lint` → `format:check` → `test` → `build` → 启动 mock 服务 → `smoke` + `e2e`（Ubuntu + Chrome）。最近 4 次 `main` push（Render Blueprint、线上运维台/调试工具台、README 截图）均 **success**（`gh run list -R ryanzhao-zy/atoms-demo` 可查）。

## 目录

```
src/lib/contracts/   策略常量 + 分诊 / 计划 / 蓝图解析与兜底校验
src/lib/agents/      orchestrator（状态机 / 审批 / 探测 / 自愈）、registry、runs（callLLM / 工具 trace）
src/lib/verify.ts    产物契约校验（静态 9 项）
src/lib/reaper.ts    非终态超时 / 待审批过期回收（返还配额）
src/lib/idempotency.ts  Idempotency-Key 准入与重放
src/lib/llm/         models（模型注册表 + 角色路由）、openai、mock、prompts
src/lib/debug/       调试工具台：上下文装配（与 orchestrator 同源）、试跑解析、请求校验、trace 链路聚合与上下文重建、ADMIN_TOKEN 门禁
src/lib/perf/        Web 性能调试：纯函数统计（metrics/report）、事件总线（bus）、浏览器采集器（monitor）、预览 iframe 探针（preview-probe）
src/lib/view/        Agent 体验层纯函数视图模型：workspace reducer / StageRail 步骤与 LaunchSequence 推导 / BuildSketch 里程碑 / PlanCard 草稿与功能行 / 行级 diff / 版本对比基线 / 建议条 / 错误文案 / Agent 元数据（+ 单测）
src/lib/store/       Store 接口 + sqlite / pg 双驱动 + 契约测试（含 jobs / run_events / rate_limits；迁移 002_infra）
src/lib/jobs/        持久化任务队列 + worker（租约/心跳/取消）+ 事件流（SSE id/after 续传）+ 进程内唤醒
src/lib/apm.ts       可选外部 APM（OTLP/HTTP JSON，no-op 默认）
src/lib/cache.ts     进程内 TTL/LRU 缓存（仅不可变版本 HTML；getOrSet 合并并发）
src/lib/billing/     商业化 Phase 1：定价/套餐（pricing）· 钱包账本服务（hold/settle/refund/recharge）· Mock 支付 Provider
src/app/api/         projects / plan / probe / messages / heal / rollback / publish / events / cancel / billing/* / admin/runs / debug/* / health
src/app/billing      /billing 积分与充值页（余额 / 套餐 / 充值码 / 流水）
src/app/admin        /admin 线上运维台（runs 汇总 + 明细）
src/app/debug        /debug 调试工具台（模板调试 + Trace 调试 / 试跑 / 校验）
src/components/      HomeClient、WorkspaceClient（计划审批卡 + 客户端探测）、AdminClient、DebugClient、PublishedView
src/components/perf/ PerfConsole（浮窗 shell）+ PerformanceTab / EventsTab / HelpTab（挂载在根布局，开发 / NEXT_PUBLIC_NUCLEUS_PERF=1 时可用）
src/components/studio/ 工作台体验组件：StageRail / PlanCard / BuildSketch / ProbeHud / HealCard / PreviewFrame / Composer / VersionFilmstrip / AgentMessage / LaunchSequence / ToastViewport / hooks
src/components/agent/  AgentAvatar / AgentBadge / AgentCore（角色人格与思考态标识）
src/components/motion/ Starfield（2D Canvas 星尘）/ sparkBurst（发布粒子）/ useReducedMotion / useLowEndDevice
scripts/             migrate.ts、worker.ts（独立 worker）、smoke.mjs、e2e.mjs、eval.mjs、live-check.mjs、seed.mjs、fake-openai-server.mjs、pg-test-server.mjs
```

## 已知限制（v1.x / v1.2+ 演进）

- 任务队列 / worker / SSE 断线续传、DB 限流、OTLP APM、不可变版本缓存、可选只读副本已提前落地（[ADR-003](docs/adr/ADR-003-infrastructure-hardening.md)）；仍待补：Redis 限流（替换边界 `Store.hitRateLimit`）、worker 池/步骤账本与 exactly-once 语义、分布式缓存、多版本迁移与回滚。
- 单请求仍受 Serverless 300s 约束（审批门拆两段请求；长任务可改用独立 worker 常驻进程 / Docker Compose）。
- 商业化 Phase 1 已落地（[ADR-004](docs/adr/ADR-004-credits-billing.md)：积分钱包/账本、hold→settle/refund、余额 0 禁止 Agent、Mock 充值码 = `ADMIN_TOKEN`、`/billing` 页面）；未做：真实 Stripe 收款/订阅周期/发票/退款、订单表、免费每日赠送 credits、多币种/分层单价（Phase 2）。
- 读副本仅用于报表 / Gallery 弱一致读（可选配置）；每日次数配额 `DAILY_GENERATION_QUOTA` 与积分余额并存。
- 匿名 cookie 鉴权（按题设无需注册）；OIDC / 多租户 / 审计在 v1.x+。
- Race Mode、Visual Editor、Cloud Lite、Discover / Remix 等平台能力见立项文档 §9 后续路线。
