# ADR-002：Agent 渐进式交付与 v1 契约冻结

| 项 | 内容 |
|---|---|
| 状态 | 已定（v1.0） |
| 日期 | 2026-12-21 |
| 关联 | [ADR-001](ADR-001-agent-design-pattern.md) · [agent-architecture.md](../agent-architecture.md) · [nucleus-v1.0-立项文档.md](../nucleus-v1.0-立项文档.md) |

**原则：一次锁契约，分阶段填实现。** v1.0 冻结「Agent / 工具 / 产物 / 事件 / 状态 / 存储 / 追踪」契约；后续版本只做「注册表 + 工具 + 提示词 + 测试」的加法，不改协议。

## 1. 渐进式交付路线

| 阶段 | 版本 | 交付 | 新增角色 / 工具 | 激活的预留契约 | 预估 |
|---|---|---|---|---|---|
| P0 | **v1.0（本期）** | 单团队最小可信闭环：分诊 → 计划 → 审批门 → 构建 → 校验/探测 → 自愈 → 版本/发布 → runs/eval | 6 角色（mike/emma/bob/alex/editor/healer）；5 工具（`project.read` `app.write` `html.validate` `runtime.probe` `version.snapshot`） | 核心契约全部生效 | 18–24h |
| P1 | v1.1 | Race Mode（N=2 候选 + 评分 + 采纳）、Visual Editor、版本 diff | `judge`（可选）；`race.score` `element.edit` `version.diff` | 事件 `race_*`；状态 `racing`；`runs.kind: race_candidate/judge/visual_edit`；`versions.kind: race`；表 `race_candidates` | ~8h |
| P2 | v1.2 | Cloud Lite 数据集合、Credits 账本、长任务 jobs、预览/生产环境 | `cloud.data.*` `cloud.deploy.*` | 事件 `credits` / `job_resumed`；表 `credit_ledger` `app_data` `jobs`；`runs.kind: cloud_call/deploy` | ~10h |
| P3 | v1.3 | Discover / Remix / 模板、账号与协作、自定义域名、GitHub 导出 | `project.export_github` | `projects` 追加 `is_public / remix_of / tags` | ~8h |
| P4 | v1.4 | worker 池、Redis 限流、migration 工具、缓存、APM | — | 契约不变（仅基础设施替换） | ~6h |
| P5 | v2.0 | 增长 Agent、多模态、多文件真实工作区 | `iris/sarah/adrian/david`；`research.search` `analytics.query` `workspace.*` | 新 Artifact（ResearchReport 等）；`runs.kind` 追加；`ModelRole: research/vision` | 分阶段 |

## 2. 冻结总则

1. **单一真源**：类型、运行时校验器、golden fixtures 收敛在 `src/lib/contracts/`。
2. **版本字段**：事件封套带 `v`；产物带 `schemaVersion`；`CONTRACT_VERSION = 1`。
3. **加法兼容**：同一 major 内只允许新增可选字段、新事件类型、新工具名、枚举末尾追加、新表/列。
4. **消费端健壮**：遇到未知事件 / 字段 / 枚举值必须忽略或兜底。
5. **破坏性变更**：新增 ADR + 升 major（`v: 2`），保留至少一版双读；不得重命名 / 删除 / 改语义。
6. **CI 门禁**：fixtures 通过校验器；store 契约在 SQLite + Postgres（PGlite）双跑。
7. **安全**：`runs.meta_json` 只存摘要，不存密钥与完整 prompt。

## 3. 锁死的契约

### 3.1 Agent

```ts
type AgentId =
  | 'mike' | 'emma' | 'bob' | 'alex' | 'editor' | 'healer'          // v1.0 启用
  | 'judge' | 'iris' | 'sarah' | 'adrian' | 'david';                // 预留

type ModelRole = 'fast' | 'coder' | 'judge' | 'research';

interface AgentSpec {
  id: AgentId;
  name: string;
  duty: string;
  trigger: AgentTrigger;
  inputs: ArtifactType[];        // 可读产物白名单
  output: ArtifactType;          // 唯一主产物
  tools: ToolName[];             // 可调工具白名单
  modelRole: ModelRole;
  loop: 'bounded-tool-loop';     // Plan → Act → Observe → Repair
  policy: AgentPolicy;
}

type AgentTrigger =
  | { kind: 'lead'; by: 'mike'; when: 'create' | 'replan' | 'resume' }
  | { kind: 'event'; on: 'plan.approved' | 'verify.failed.runtime' | 'user.edit' };
```

规则：
- **只有 Mike 调度**；专家不互相调用，只产出主产物（显式 handoff）；
- 每个 Agent 调用 = 1 条 `runs`；工具与输入按白名单；
- 每个角色只产出 1 类主产物；无下游消费者的角色不上场（Bob 仅复杂需求）；
- **模型决定内容与修复**（分诊角色 / 计划 / 代码 / 修复方案）；**harness 决定流程、工具白名单与执行、通过判定与次数封顶**（重试 ≤1、自愈 ≤1）。

| Agent | trigger | inputs | output | tools | modelRole |
|---|---|---|---|---|---|
| `mike` | `lead:create` | UserPrompt | `TriageResult` + `Brief` | `project.read` | fast |
| `emma` | 计划阶段 | `Brief` | `Plan` | `project.read` | fast |
| `bob` | `complexity = complex` | `Brief` + `Plan(draft)` | `Blueprint` | `project.read` | fast |
| `alex` | `plan.approved` / `user.edit` | `Plan(approved)` + `AppArtifact?` | `AppArtifact` | `project.read` `app.write` `html.validate` `runtime.probe` | coder |
| `healer` | `verify.failed.runtime` | `AppArtifact` + `VerifyReport` + `Brief` | `AppArtifact` | 同上 | coder |
| `editor` | `user.edit` | `AppArtifact` + `Instruction` | `AppArtifact` | 同上 | coder |

### 3.2 Tool

```ts
type ToolName =
  | 'project.read' | 'app.write' | 'html.validate' | 'runtime.probe' | 'version.snapshot'   // v1.0
  | 'element.edit' | 'race.score' | 'version.diff'
  | 'cloud.data.list' | 'cloud.data.read' | 'cloud.data.write' | 'cloud.deploy.preview' | 'cloud.deploy.prod'
  | 'project.export_github'
  | 'research.search' | 'analytics.query' | 'workspace.fs' | 'workspace.terminal' | 'workspace.build';  // 预留

interface ToolSpec {
  name: ToolName;
  inputSchema: object;           // JSON Schema
  outputSchema: object;
  sideEffect: 'none' | 'artifact' | 'state';
  idempotent: boolean;
  timeoutMs: number;
  errorCodes: ToolErrorCode[];
}

type ToolResult<O> =
  | { ok: true; data: O }
  | { ok: false; error: { code: ToolErrorCode; message: string; retryable: boolean } };
```

规则：
- 工具是 Agent 唯一观察/写入世界的方式；工具内不调 LLM；模型以工具意图发起动作（如 `app.write(html)`），runner 校验白名单后执行并把 `ToolResult` 回灌作为观察（越权/失败均以 `ok:false` 返回给模型）；
- 失败必须返回 `code` + 中文 `message` + `retryable`；
- 系统状态（状态机、版本、计划）只由 orchestrator 写；`version.snapshot` 由 orchestrator 调用，不由模型触发；
- 破坏性改动需新工具名（如 `app.write.v2`）。

| v1.0 工具 | 输入 | 输出 | 说明 |
|---|---|---|---|
| `project.read` | `{ projectId, kinds? }` | `ProjectContext` | 读计划 / 当前版本 / 上轮错误 / 修改要求 |
| `app.write` | `{ projectId, html, kind, parentVersionId? }` | `{ artifactRef }` | 写候选产物，不改 current |
| `html.validate` | `{ html }` | `VerifyReport`（static） | 契约 9 项 + 截断检测 |
| `runtime.probe` | `{ versionId }` | `VerifyReport`（probe） | 客户端隐藏 iframe + bridge 2.5s → `POST /probe` 回报；eval 用 Playwright |
| `version.snapshot` | `{ projectId, artifactRef, kind, summary, meta }` | `VersionRef` | 入库、切 current |

### 3.3 Artifact

```ts
type ArtifactType =
  | 'TriageResult' | 'Brief' | 'Plan' | 'Blueprint' | 'AppArtifact' | 'VerifyReport' | 'HumanDecision' | 'Instruction'
  // 预留：ResearchReport / CandidateScore / DataChange / DeployResult / GrowthReport

interface ArtifactEnvelope<T> {
  type: ArtifactType;
  schemaVersion: 1;
  id: string;
  projectId: string;
  createdAt: number;
  data: T;
}
```

```ts
interface TriageResult { complexity: 'simple' | 'standard' | 'complex'; roles: { id: AgentId; reason: string }[]; skipped: { id: AgentId; reason: string }[]; summary: string }
interface Brief { goal: string; audience?: string; constraints: string[]; deliverables: string[]; successCriteria: string[] }
interface Plan { title: string; summary: string; features: string[]; interactions: string[]; blueprint?: Blueprint }
interface Blueprint { pages: { name: string; purpose: string }[]; dataModel: { name: string; fields: string[] }[]; interactions: { name: string; behavior: string }[]; techNotes: string[] }
interface AppArtifact { html: string; kind: 'initial' | 'edit' | 'heal' /* 预留 'race' */ }
interface VerifyIssue { code: string; severity: 'blocker' | 'warning'; message: string; detail?: string }
interface VerifyReport { stage: 'static' | 'probe'; ok: boolean; issues: VerifyIssue[] }
interface HumanDecision { action: 'approve' | 'edit' | 'replan'; edited: boolean; auto: boolean; plan?: Plan }
```

### 3.4 Handoff / 编排

```ts
interface DelegateCommand {
  runId: string;
  from: 'mike';
  to: AgentId;
  inputs: { type: ArtifactType; id: string; schemaVersion: 1 }[];
  instruction: string;
  policy: AgentPolicy;
}

interface AgentResult {
  runId: string;
  agent: AgentId;
  status: 'succeeded' | 'failed' | 'blocked';
  output?: { type: ArtifactType; id: string; schemaVersion: 1 };
  error?: { code: ErrorCode; message: string; retryable: boolean };
  usage: { model: string; promptTokens: number; completionTokens: number; durationMs: number; ttftMs: number; costEst: number };
}
```

规则：同项目同时最多 1 个活跃 `runId`（单飞）；状态只由 orchestrator 写；禁止 Agent 间自由对话；每个 Delegate / Result 写 `runs`。

### 3.5 事件（SSE，封套 `v: 1`）

```ts
type EventEnvelope =
  | { v: 1; ts: number; type: 'project'; project: { id: string; slug: string; title: string } }
  | { v: 1; ts: number; type: 'stage'; agent: AgentId; status: 'start' | 'done'; label: string }
  | { v: 1; ts: number; type: 'triage'; complexity: TriageResult['complexity']; roles: TriageResult['roles']; skipped: TriageResult['skipped']; summary: string }
  | { v: 1; ts: number; type: 'plan_draft'; planId: string; plan: Plan; status: 'draft' }
  | { v: 1; ts: number; type: 'plan_approved'; planId: string; edited: boolean; auto: boolean }
  | { v: 1; ts: number; type: 'delta'; agent: AgentId; text: string }
  | { v: 1; ts: number; type: 'verify'; stage: 'static' | 'probe'; ok: boolean; issues: VerifyIssue[] }
  | { v: 1; ts: number; type: 'probe_request'; versionId: string; windowMs: number }
  | { v: 1; ts: number; type: 'heal'; trigger: 'static' | 'probe'; attempt: number; ok: boolean }
  | { v: 1; ts: number; type: 'version'; version: VersionDTO }
  | { v: 1; ts: number; type: 'error'; code: ErrorCode; message: string; retryable?: boolean }
  | { v: 1; ts: number; type: 'done'; projectId: string; status: ProjectStatus; versionId?: string };

// 预留（v1 不发出）：v1.1 race_started | candidate_delta | candidate_scored | race_adopted；v1.2 credits | job_resumed
```

规则：事件名与 payload 语义不改；`done` 永远最后一帧且给终态；`error` 可出现在 `done` 前；`delta` 仅可见文本流；所有事件带 `v`、`ts`。

顺序：`project → stage(mike) → triage → stage(emma) → plan_draft → [done(awaiting_approval) | plan_approved → stage(alex) → delta* → verify(static) → probe_request → verify(probe) → [heal → stage(healer) → delta* → verify(static) → probe_request → verify(probe)] → version → done(ready|error)]`

### 3.6 状态机

```ts
type ProjectStatus =
  | 'planning' | 'awaiting_approval' | 'building' | 'verifying' | 'healing' | 'ready' | 'error'
  | 'racing'; // 预留 v1.1
```

```
create → planning
plan_ready (review) → awaiting_approval ; (fast) → building
approve/edit → building ; replan → planning
build_done → verifying
verify_ok → ready
verify_fail_static → building (retry=1) | error (用尽)
verify_runtime_err → healing → verifying
any failure/timeout/cancel → error
```

任何非终态超时/中断必须落到 `ready / error / awaiting_approval`，不允许悬挂；`awaiting_approval` 可编辑 / 重规划 / 放弃。

### 3.7 策略与错误码

```ts
const CONTRACT_VERSION = 1;

type ErrorCode =
  // 入口 / 状态
  | 'INVALID_ARGUMENT' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND'
  | 'IDEMPOTENCY_CONFLICT' | 'STATE_CONFLICT' | 'CONFIRM_EXPIRED'
  | 'QUOTA_EXCEEDED' | 'RATE_LIMITED'
  // 执行 / 产物
  | 'LLM_AUTH' | 'LLM_RATE_LIMIT' | 'LLM_TIMEOUT' | 'LLM_TRUNCATED' | 'LLM_BAD_OUTPUT'
  | 'VALIDATION_FAILED' | 'RETRY_EXHAUSTED' | 'PROBE_TIMEOUT' | 'PROBE_RUNTIME_ERROR' | 'HEAL_BUDGET_EXHAUSTED'
  | 'INTERRUPTED' | 'CANCELLED' | 'INTERNAL'
  | 'CLOUD_UNAVAILABLE' | 'DEPLOY_FAILED' | 'RACE_FAILED';   // 预留 v1.2+

interface AgentPolicy {
  maxRolesPerRun: 4;
  staticRetriesPerVersion: 1;
  healsPerVersion: 1;          // 熔断，硬上限
  probeWindowMs: 2500;
  planTtlMs: 604800000;        // awaiting_approval 有效期 7 天（过期 → CONFIRM_EXPIRED）
  staleRunTimeoutMs: 600000;   // 非终态超 10 分钟由 reaper 收口为 INTERRUPTED
  llmTimeoutMs: number;        // env 可配
  probeOnTimeout: 'pass-with-warning';
}
```

**HTTP 错误信封**：非 2xx 与 SSE `error` 共用 code 枚举，结构 `{ error: { code, message, retryable, traceId } }`（`traceId` = runId；无 run 时为请求 traceId）。400 语法/参数；422 语义不满足约束（如额度不足）；401/403 鉴权/授权；404 不存在或跨 owner（掩盖存在性）；409 状态冲突 / 幂等冲突 / 确认过期；429 限流（带 `Retry-After`）；500 内部。

**失败矩阵（节选）**：

| 错误 | HTTP / 呈现 | retryable | 状态与补偿 |
|---|---|---|---|
| `INVALID_ARGUMENT` | 400 | 否 | 无副作用，不扣配额 |
| `UNAUTHENTICATED` / `FORBIDDEN` / `NOT_FOUND` | 401 / 403 / 404 | 否 | 跨 owner 返回 404；无副作用 |
| `QUOTA_EXCEEDED` | 422 | 否 | 准入失败，无副作用 |
| `RATE_LIMITED` | 429 + `Retry-After` | 是 | 入口拒绝，无副作用 |
| `STATE_CONFLICT` / `IDEMPOTENCY_CONFLICT` | 409 | 否 | 不改状态；返回当前资源 / 冲突说明 |
| `CONFIRM_EXPIRED` | 409 | 否 | 审批过期，项目转 `error`；可重新发起 |
| `LLM_TIMEOUT` / `LLM_BAD_OUTPUT` / `LLM_TRUNCATED` | SSE `error` | 否（不自动重发；截断/校验失败回灌模型修复 ≤1） | 项目 `error`（或保留旧版本为 `ready`）；配额返还；写 runs |
| `VALIDATION_FAILED` / `RETRY_EXHAUSTED` | SSE `error` | 否 | 模型修复 ≤1 次后仍失败 → `error`；配额返还 |
| `HEAL_BUDGET_EXHAUSTED` | SSE `verify` / 状态 | 否 | 保留原版本并标注「自检未通过」 |
| `PROBE_TIMEOUT` | SSE `verify` warning | — | `pass-with-warning`，不阻塞 |
| `INTERRUPTED` | 状态接口 / 线上运维台 | 否 | reaper CAS 回收非终态为 `error`；配额按 runId 返还 |
| `CANCELLED` | SSE `error` / 状态 | 否 | 取消级联；配额返还 |
| `INTERNAL` | 500 | 视情况 | 记录 runs；不泄露内部信息 |

### 3.8 存储 / 路由 / 审批 / 观测

**Store（表与字段锁定，新表新列只增不改）**

| 表 | 字段 |
|---|---|
| `projects` | id, slug, owner, is_seed, title, initial_prompt, status, current_version_id, `active_run_id`（fencing token）, `publish_mode`('latest'\|'pinned'), `published_version_id`, created_at, updated_at |
| `plans` | id, project_id, version, status('draft'\|'approved'\|'edited'\|'superseded'\|'expired'), content_json, edited_by_user, created_at, approved_at, expires_at |
| `messages` | id, project_id, role, kind('prompt'\|'edit'\|'heal'\|'plan'\|'result'), content, version_id, created_at |
| `versions` | id, project_id, number, kind('initial'\|'edit'\|'heal'；预留 'race'), html, summary, plan_json, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at；`UNIQUE(project_id, number)` |
| `runs` | id, project_id, run_id, kind('triage'\|'plan'\|'build'\|'edit'\|'heal'\|'validate'\|'probe'\|'retry'；预留 race_candidate/judge/visual_edit/cloud_call/deploy), agent, tool, status, model, prompt_version, prompt_tokens, completion_tokens, cost_est, duration_ms, ttft_ms, error_code, meta_json, created_at |
| `quotas` | owner, day, used, limit, updated_at（准入 hold：used+1；失败 / 取消 / 中断按 run 终态 CAS 返还一次） |
| `idempotency_keys` | owner, key, endpoint, request_hash, resource_id, response_status, response_body, created_at；`UNIQUE(owner, key)` |

预留表（v1 不建）：`race_candidates`（v1.1）、`credit_ledger` / `app_data` / `jobs`（v1.2）。时间戳统一 epoch ms；SQLite 与 Postgres 同一契约测试。

**迁移纪律**：`scripts/migrate.ts`（`pnpm db:migrate`）+ `schema_migrations` 版本表；expand / contract、只增不删、幂等；**生产禁止自动建表 / 改 schema**（启动只校验 schema 版本）；先 SQL 后代码。

**模型路由**：`ModelSpec{id, baseUrl, model, priceInPerM, priceOutPerM, maxOutputTokens, roles[]}`；`ROUTING`：mike/emma/bob → `fast`，alex/editor/healer → `coder`（预留 judge → `judge`，iris → `research`）；路由是配置不是模型自选；`runs.model` 记录实际值；`cost_est = prompt_tokens×priceIn/1e6 + completion_tokens×priceOut/1e6`。

**HITL**：`POST /api/projects/:id/plan { action: 'approve' | 'edit' | 'replan', plan?: Plan }`；仅 `awaiting_approval` 可调，否则 `409 STATE_CONFLICT`；`approve/edit` 以 SSE 继续构建流（`plan_approved{edited, auto}`），`replan` 以 SSE 返回新的 `plan_draft`（旧版 superseded）；`fast` 模式自动 `HumanDecision{action:'approve', edited:false, auto:true}`。

**Probe 握手**：SSE `probe_request { versionId, windowMs }` → 客户端加载 `/api/versions/:id/raw?bridge=1` 隐藏 iframe 探测 → `POST /api/projects/:id/probe { versionId, ok, issues[] }`（仅接受当前 runId/versionId）；服务端等待超时（默认 15s）按 `probeOnTimeout: pass-with-warning` 处理。

**可观测**：每次 LLM 调用、工具调用、状态迁移各写一条 `runs`，`run_id` 串联一次用户动作；`ttft_ms` = 请求发出到首个可见内容 token；`prompt_version` 记录实际生效提示词版本；`/admin` 与 `scripts/eval.mjs` 只读 runs + artifacts；不记录 prompt 全文、用户原话与密钥。

**幂等**：写接口接受 `Idempotency-Key`（客户端生成、重试复用）；`(owner, key)` 唯一：同 key 同 `request_hash` 重放首次响应（`Idempotent-Replayed: 1`），同 key 不同 hash → `409 IDEMPOTENCY_CONFLICT`。v1.0 覆盖 `POST /api/projects` 与 `POST /api/projects/:id/plan`。

**鉴权（对象级授权）**：写接口（plan / messages / heal / probe / rollback / publish / delete）校验 owner cookie 归属，跨 owner 返回 404（掩盖存在性），缺失 → 401；`/admin` 需 `ADMIN_TOKEN`；`/api/projects/:id/probe` 仅接受 owner + 当前 runId / versionId；`/api/versions/:id/raw` 与 `/p/[slug]` 为公开预览 / 发布通道。

**并发与终态**：每次用户动作分配新 `runId`；状态迁移 CAS 必须匹配 `status + active_run_id`（rowcount=1 才是唯一写者）；run 终态 `succeeded / failed / cancelled` 无出边；非法转移 `409 STATE_CONFLICT`；非终态超 `staleRunTimeoutMs` 由 reaper（读时惰性 + 可选定时）CAS 置 `error(INTERRUPTED)`；LLM 超时 / 断流视为结果未知，不自动重发。

**健康探针**：`GET /api/health/live`（进程存活，不查依赖）；`GET /api/health/ready`（DB ping，失败 503）；`GET /api/health` 兼容别名 → ready。

## 4. 不锁的内容

提示词文本与示例；模型供应商 / 模型 ID / 单价（配置）；UI 布局；评分权重与阈值；限流与配额数值（env）；内部模块划分与实现细节。

## 5. 契约变更规则

1. 对 §3 锁定项的修改 → 新增 ADR（编号递增），说明动机、兼容性影响与迁移方案；
2. 加法变更（可选字段 / 新事件 / 新工具 / 枚举末尾追加 / 新表）→ 同步 fixtures 与契约测试即可；
3. 破坏性变更 → 升 `v` / `schemaVersion`，契约测试保留旧 fixtures 双读至少一个版本；
4. CI 拦截：fixtures 或契约测试失败不得合并。
