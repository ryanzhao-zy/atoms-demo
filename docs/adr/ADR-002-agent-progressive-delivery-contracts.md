# ADR-002：Agent 渐进式交付与 v1 契约冻结

| 项 | 内容 |
|---|---|
| 状态 | 已定（v1.0） |
| 日期 | 2026-12-21 |
| 关联 | [ADR-001](ADR-001-agent-design-pattern.md) · [ADR-003](ADR-003-infrastructure-hardening.md) · [ADR-004](ADR-004-credits-billing.md) · [Agent 架构](../05-agent-architecture.md) · [立项文档](../04-立项文档.md) |

**原则：一次锁契约，分阶段填实现。** v1.0 冻结 Agent / 工具 / 产物 / 事件 / 状态 / 存储 / 追踪契约；后续版本只做「注册表 + 工具 + 提示词 + 测试」的加法，不改协议。类型的事实源在 `src/lib/types.ts` 与 `src/lib/contracts/`。

![v1 冻结契约关系](../diagrams/adr-002-contract-map.svg)

*图：v1 冻结契约的分层关系；新增能力只在外层做加法。*

## 1. 渐进式交付路线

| 阶段 | 版本 | 交付 | 新增角色 / 工具 | 预留契约 |
|---|---|---|---|---|
| P0 | **v1.0** | 单团队可信闭环：分诊 → 计划 → 审批门 → 构建 → 校验 / 探测 → 自愈 → 版本 / 发布 → runs / eval | 6 角色；5 工具 | 核心契约全部生效 |
| P1 | v1.1 | Race-lite、Visual Editor、步骤账本 | `judge`；`race.score` `element.edit` | 事件 `race_*`；状态 `racing`；`runs.kind: race_candidate/judge/visual_edit`；`versions.kind: race` |
| P2 | v1.2 | Cloud Lite、商业化 Phase 2、worker 池 / Redis 限流 | `cloud.data.*` `cloud.deploy.*` | 云工具、订单 / 订阅相关表 |
| P3 | v1.3 | Discover / Remix / 模板、账号协作、自定义域名、GitHub 导出 | `project.export_github` | `projects` 追加 `is_public / remix_of / tags` |
| P4 | v2.0 | 增长 Agent、多模态、真实工作区与沙箱（多文件产物源码已在 v1.0 落地，交付仍内联为单页 HTML） | `iris/sarah/adrian/david`；工作区工具 | 新 Artifact / `runs.kind` / `ModelRole: research/vision` |

> 提前落地（均为加法，不破坏本 ADR）：ADR-003 的 `jobs / run_events / rate_limits` 与 `GET /events` / `POST /cancel`；ADR-004 的 `wallets / credit_ledger` 与 `INSUFFICIENT_CREDITS`（402）；产物层多文件工程（`versions.files_json` + `AppArtifact.files` + `GET /api/versions/:id/files`，迁移 `005_multi_file`），同时 `PROMPT_VERSION` 由 `v1.0.0` 升到 `v1.1.1`（构建契约改为「多文件工程优先 / 单 HTML 兜底」，旧 run 在 `/debug` 试跑会标 `promptVersionMismatch`）；服务端沙箱验收（ADR-006：`versions.verify_json` + `runs.kind='verify'` + `verify.stage='server'` + `heal.trigger='server'` 预留 + `VERIFY_REQUIRED`，迁移 `006_server_verify`）。

## 2. 冻结总则

1. **单一真源**：类型、运行时校验器、golden fixtures 收敛在 `src/lib/contracts/`。
2. **版本字段**：事件封套带 `v: 1`；产物带 `schemaVersion`；`CONTRACT_VERSION = 1`。
3. **加法兼容**：同一 major 内只允许新增可选字段、新事件 / 工具名、枚举末尾追加、新表 / 列。
4. **消费端健壮**：遇到未知事件 / 字段 / 枚举值必须忽略或兜底。
5. **破坏性变更**：新增 ADR + 升 major（`v: 2`），保留至少一版双读；不得重命名 / 删除 / 改语义。
6. **CI 门禁**：fixtures 通过校验器；Store 契约在 SQLite + Postgres（PGlite）双跑。
7. **安全**：`runs.meta_json` 只存摘要，不存密钥与完整 prompt。

## 3. 冻结契约

### 3.1 Agent

- `AgentId = mike | emma | bob | alex | editor | healer`（预留 `judge | iris | sarah | adrian | david`）；`ModelRole = fast | coder | judge | research`。
- `AgentSpec { id, name, duty, trigger, inputs: ArtifactType[], output: ArtifactType, tools: ToolName[], modelRole, loop: 'bounded-tool-loop', policy }`。
- 规则：只有 Mike 调度；专家不互相调用，只产出主产物（显式 handoff）；每个 Agent 调用 = 1 条 `runs`；每角色只产 1 类主产物，无下游消费者的角色不上场（Bob 仅复杂需求）；模型决定内容与修复，harness 决定流程 / 白名单 / 通过判定 / 次数封顶（重试 ≤1、自愈 ≤1）。

| Agent | trigger | inputs | output | tools | modelRole |
|---|---|---|---|---|---|
| `mike` | `lead:create` | UserPrompt | `TriageResult` + `Brief` | `project.read` | fast |
| `emma` | 计划阶段 | `Brief` | `Plan` | `project.read` | fast |
| `bob` | `complexity = complex` | `Brief` + `Plan(draft)` | `Blueprint` | `project.read` | fast |
| `alex` | `plan.approved` / `user.edit` | `Plan(approved)` + `AppArtifact?` | `AppArtifact` | `project.read` `app.write` `html.validate` `runtime.probe` | coder |
| `healer` | `verify.failed.runtime` | `AppArtifact` + `VerifyReport` + `Brief` | `AppArtifact` | 同上 | coder |
| `editor` | `user.edit` | `AppArtifact` + `Instruction` | `AppArtifact` | 同上 | coder |

### 3.2 Tool

- `ToolName = project.read | app.write | html.validate | runtime.probe | version.snapshot`（预留 `element.edit / race.score / version.diff / cloud.* / project.export_github / workspace.*`）。
- `ToolSpec { name, inputSchema, outputSchema, sideEffect: 'none' | 'artifact' | 'state', idempotent, timeoutMs, errorCodes }`；`ToolResult<T> = { ok: true; data } | { ok: false; error: { code, message, retryable } }`。
- 规则：工具是 Agent 唯一观察 / 写入世界的方式；工具内不调 LLM；模型以工具意图发起动作，runner 校验白名单后执行并把 `ToolResult` 回灌；失败返回 `code + 中文 message + retryable`；状态机 / 版本 / 计划只由 orchestrator 写，`version.snapshot` 不由模型触发。

| 工具 | 输入 → 输出 | 说明 |
|---|---|---|
| `project.read` | `{projectId, kinds?}` → `ProjectContext` | 读计划 / 当前版本 / 上轮错误 / 修改要求 |
| `app.write` | `{projectId, html, files?, kind, parentVersionId?}` → `{artifactRef}` | 写候选产物，不改 current |
| `html.validate` | `{html, rawText}` → `VerifyReport`（static） | 单 HTML：契约 9 项 + 截断检测；project 围栏多文件：先 esbuild 内联为单 HTML，再在源码文件集上判定（构建失败 / 残留 `<script src>` → `BUILD_FAILED` blocker） |
| `runtime.probe` | `{versionId}` → `VerifyReport`（probe） | 客户端隐藏 iframe + bridge 2.5s → `POST /probe`；eval 用 Playwright |
| `version.snapshot` | `{projectId, artifactRef, kind, summary, meta}` → `VersionRef` | 入库、按结果切 current |

### 3.3 Artifact

- `ArtifactType = TriageResult | Brief | Plan | Blueprint | AppArtifact | VerifyReport | HumanDecision | Instruction`（预留 `ResearchReport / CandidateScore / DataChange / DeployResult / GrowthReport`）。
- 封套：`ArtifactEnvelope<T> { type, schemaVersion: 1, id, projectId, createdAt, data: T }`。
- 关键结构：`TriageResult { complexity: simple|standard|complex; roles; skipped; summary }`；`Plan { title, summary, features[], interactions[], blueprint? }`；`Blueprint { pages[], dataModel[], interactions[], techNotes[] }`；`AppArtifact { html, files?: Record<string,string> | null, kind: initial|edit|heal }`（`files` 为可选增量字段：project 围栏的多文件源码，`html` 始终是平台内联打包后的交付文档，缺省即单 HTML）；`VerifyReport { stage: static|probe, ok, issues[] }`。
- `VerifyIssue.code` 为开放字符串（只加不改）：探测阶段除 `RUNTIME_ERROR` 外，新增布局缺陷码 `LAYOUT_OVERFLOW` / `LAYOUT_MISALIGNED` / `CONTROL_OFFSCREEN`（blocker，与运行时错误同样触发 ≤1 次/版本的自愈）与 `LAYOUT_IRREGULAR_SPACING`（warning，只进 runs 与修复卡）。判定口径集中在 `src/lib/layout-check.ts` 纯函数，bridge 只负责采样几何（新增 `layout-geometry` 内部消息，非 SSE 协议字段）。

### 3.4 Handoff / 编排

- `DelegateCommand { runId, from: 'mike', to: AgentId, inputs, instruction, policy }`；`AgentResult { runId, agent, status, output?, error?, usage }`。
- 规则：同项目同时最多 1 个活跃 `runId`（单飞）；状态只由 orchestrator 写；禁止 Agent 间自由对话；每个 Delegate / Result 写 `runs`。

### 3.5 事件（SSE，封套 `{ v: 1, ts, type, … }`）

| 事件 | 关键字段 |
|---|---|
| `project` | `project { id, slug, title }` |
| `stage` | `agent, status: start\|done, label` |
| `triage` | `complexity, roles, skipped, summary` |
| `plan_draft` | `planId, plan, status: draft` |
| `plan_approved` | `planId, edited, auto` |
| `delta` | `agent, text`（仅可见文本流） |
| `verify` | `stage: static\|probe, ok, issues[]` |
| `probe_request` | `versionId, windowMs` |
| `heal` | `trigger: static\|probe, attempt, ok` |
| `version` | `version: VersionDTO` |
| `error` | `code, message, retryable?, traceId?` |
| `done` | `projectId, status, versionId?` |

- 事件名与 payload 语义不改；`done` 永远最后一帧且给终态；`error` 可出现在 `done` 前；所有事件带 `v`、`ts`。
- 帧格式 `id: <eventId>\ndata: <json>\n\n`（ADR-003），支持 `Last-Event-ID` / `after` / `run` 续传；预留事件（v1 不发出）：`race_started | candidate_delta | candidate_scored | race_adopted | job_resumed`。

### 3.6 状态机

- `ProjectStatus = planning | awaiting_approval | building | verifying | healing | ready | error`（预留 `racing`）。
- 迁移：`create → planning`；review 计划完成 → `awaiting_approval`；fast → `building`；`approve/edit → building`；`replan → planning`；`build_done → verifying`；`verify_ok → ready`；静态失败 → `building`（retry=1）或 `error`；运行时错误 → `healing → verifying`；任何失败 / 超时 / 取消 → `error`（有旧版本可保留为 `ready`）。
- 失败收口不是终点：`error` 项目可经 `POST /api/projects/:id/retry` 用户显式重试（客户端不自动重发）——最新计划 approved / edited → `error → building` 复用计划重放构建；无可用计划（规划失败 / 计划过期）→ `error → planning` 重新走审批门；`action=replan` 强制重新规划。均分配新 `runId`、CAS 唯一写者、按 `runId` 冻结 hold，与首次动作同管线。
- 任何非终态超时 / 中断必须收敛到 `ready / error`（审批可停 `awaiting_approval`），不允许悬挂。

### 3.7 策略、错误码与错误信封

- `AgentPolicy`：`maxRolesPerRun = 4`；`staticRetriesPerVersion = 1`；`healsPerVersion = 1`（熔断硬上限）；`probeWindowMs = 2500`（指手机主窗口;探针同批跑 390×844 与 1280×800 双视口几何采样）；`planTtlMs = 7 天`；`staleRunTimeoutMs = 10 分钟`；`probeOnTimeout = 'pass-with-warning'`；`llmTimeoutMs` env 可配。
- `ErrorCode`：入口 / 状态 `INVALID_ARGUMENT · UNAUTHENTICATED · FORBIDDEN · NOT_FOUND · IDEMPOTENCY_CONFLICT · STATE_CONFLICT · CONFIRM_EXPIRED · QUOTA_EXCEEDED · RATE_LIMITED`；执行 / 产物 `LLM_AUTH · LLM_RATE_LIMIT · LLM_TIMEOUT · LLM_TRUNCATED · LLM_BAD_OUTPUT · VALIDATION_FAILED · RETRY_EXHAUSTED · PROBE_TIMEOUT · PROBE_RUNTIME_ERROR · HEAL_BUDGET_EXHAUSTED · INTERRUPTED · CANCELLED · INTERNAL`（预留 `CLOUD_UNAVAILABLE · DEPLOY_FAILED · RACE_FAILED`）；ADR-004 追加 `INSUFFICIENT_CREDITS`（402）。
- **HTTP 错误信封**：`{ error: { code, message, retryable, traceId } }`，与 SSE `error` 共用 code 枚举；run 启动后 `traceId = runId`（无 run 时为请求 traceId）。400 参数；422 语义不满足（配额等）；401/403 鉴权；404 不存在或跨 owner；409 状态 / 幂等冲突 / 过期；429 限流（`Retry-After`）；500 内部。

| 错误 | HTTP / 呈现 | retryable | 状态与补偿 |
|---|---|---|---|
| `INVALID_ARGUMENT` | 400 | 否 | 无副作用，不扣配额 / 积分 |
| `UNAUTHENTICATED / FORBIDDEN / NOT_FOUND` | 401 / 403 / 404 | 否 | 跨 owner 返回 404；无副作用 |
| `QUOTA_EXCEEDED` / `INSUFFICIENT_CREDITS` | 422 / 402 | 否 | 准入失败，无副作用 |
| `RATE_LIMITED` | 429 + `Retry-After` | 是 | 入口拒绝，无副作用 |
| `STATE_CONFLICT / IDEMPOTENCY_CONFLICT` | 409 | 否 | 不改状态；返回当前资源 / 冲突说明 |
| `CONFIRM_EXPIRED` | 409 | 否 | 审批过期，项目转 `error`；可重新发起 |
| `LLM_* / VALIDATION_FAILED` | SSE `error` | 否（不自动重发；修复 ≤1） | 项目 `error` 或保留旧版本 `ready`；配额 / 积分退回；写 runs |
| `RETRY_EXHAUSTED` | SSE `error` | 是（不自动重发；用户可显式 `/retry`） | 项目 `error`；配额 / 积分退回；写 runs；修复 ≤1 |
| `HEAL_BUDGET_EXHAUSTED` | SSE `error` + `done` | 否 | 保留旧版本并标注「自检未通过」 |
| `PROBE_TIMEOUT` | SSE `verify` warning | — | `pass-with-warning`，不阻塞 |
| `INTERRUPTED / CANCELLED` | 状态接口 / SSE `error` | 否 | reaper 或取消收口；按 `runId` 退回配额 / 积分 |
| `INTERNAL` | 500 | 视情况 | 记录 runs；不泄露内部信息 |

### 3.8 存储 / 路由 / 审批 / 观测

- **Store**：唯一写库入口（SQLite / Postgres 双驱动同一接口 + 共享契约测试）；`projects / plans / messages / versions / runs / quotas / idempotency_keys` + ADR-003 的 `jobs / run_events / rate_limits` + ADR-004 的 `wallets / credit_ledger`；表结构见 [立项文档 §2 数据模型](../04-立项文档.md)。
- **CAS 与迁移**：`casUpdateProject` 匹配 `status + active_run_id`，rowcount=1 才生效；`scripts/migrate.ts` 显式迁移（expand、只增不删、幂等，生产不自动建表）；新查询同时改 SQLite / Postgres / 契约测试。
- **路由（v1 + 加法）**：`POST /api/projects`、`POST /api/projects/:id/plan`、`POST /api/projects/:id/probe`、`POST /api/projects/:id/messages`、`POST /api/projects/:id/heal`、`POST /api/projects/:id/rollback`、`POST /api/projects/:id/publish`、`GET /api/versions/:id/raw`；ADR-003 追加 `GET /api/projects/:id/events`、`POST /api/projects/:id/cancel`；`error` 失败重试追加 `POST /api/projects/:id/retry`（复用计划重新构建，或回到 planning 重规划）；另含 `PATCH / DELETE /api/projects/:id`、billing、admin、debug、health。
- **审批时序**：事件按 `project → stage(mike) → triage → stage(emma) → plan_draft → done(awaiting_approval) | plan_approved → stage(alex) → delta* → verify(static) → probe_request → verify(probe) → [heal → stage(healer) → delta* → verify(static) → probe_request → verify(probe)] → version → done(ready|error)` 顺序发出。
- **迭代链路 · 诉求提炼（v1.1.2 加法，不改事件协议）**：`/messages` 判为 edit 后，`runEdit` 先跑一步 **Mike 诉求提炼**（内部步骤，`runs.kind=refine`，fast 模型）：输入用户反馈原话 + 项目 / 计划 / 当前版本摘要，输出 1–3 行具体改动指令；提炼失败或判定「无明确改动诉求」则回退原话，不阻塞迭代。原话 + 提炼结果一并进入 Editor 上下文。SSE 无新事件类型；refine span 只读不可重放，trace 里 `refine.meta.instruction`（原话）→ `edit.meta.refinedRequirement`（提炼）两级留痕。
- **观测**：`runs` 记录 `run_id / kind / agent / tool / model / prompt_version / tokens / cost_est / duration_ms / ttft_ms / error_code / meta_json`；不存 prompt 全文与密钥；`/admin`、`/debug`、`eval` 读同一份数据。

## 4. 不锁的内容

提示词措辞与内部装配、模型选型与参数、UI 组件与动效、队列 / 缓存 / APM 等基础设施实现、测试组织方式、文档结构。

## 5. 契约变更规则

1. 任何破坏性变更（删字段 / 改语义 / 改枚举含义）必须新增 ADR、升 `CONTRACT_VERSION` 与事件 `v`，并保留至少一版双读。
2. 加法变更（新事件 / 工具 / 角色 / 表列 / 可选字段）同步更新 `src/lib/types.ts`、契约测试与黄金集 fixtures，必要时更新本 ADR 的预留清单。
3. fixtures 版本门禁 `GOLDEN_FIXTURES_VERSION = 1`；破坏性契约变更需升版本并同步本文件。
