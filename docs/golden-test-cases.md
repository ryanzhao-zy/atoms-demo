# Nucleus v1.0 · 黄金集测试用例（Golden Set）

> 固定、版本化、可重复执行的「输入 → 期望行为」用例集：覆盖 v1.0 可信主链路（G1–G4）的核心承诺与高破坏性边界（契约 / 状态机 / 校验 / 探测自愈 / 幂等 / 权限 / 可观测），作为提交与发版前的回归门禁。
> 关联：[立项文档 §7 验收](nucleus-v1.0-立项文档.md)、[ADR-002 契约](adr/ADR-002-agent-progressive-delivery-contracts.md)、[eval 报告](eval/report-2026-12-21-live-baseline.md)。

## 0. 黄金集 vs 活体评测（互补关系）

| | 黄金集（本文件） | 活体评测（`pnpm eval`） | 真实模型自检（`pnpm check:live`） |
|---|---|---|---|
| 判定方式 | **确定性断言**：解析归一结果 / 状态迁移 / SSE 事件序 / 落库数据 / HTTP 状态 | 真实模型输出 + Playwright 运行时探测 | 真实端点连通与产物可用性 |
| 依赖 | 无网络、无 Key（内存 SQLite / Mock / 本机浏览器） | live 模型 + 浏览器 + 服务 | live 模型 + 服务 |
| 回答的问题 | 「工程行为有没有被改坏」 | 「生成质量 / 自愈率 / 时延 / tokens 有没有退化」 | 「真实模型链路是否跑得通」 |
| 适用改动 | 任意提交（CI 门禁） | 提示词 / 模型 / 校验策略 / 路由改动 | 端点 / 模型 / 环境变量改动 |

## 1. 分层与运行命令

| 层 | 用例载体 | 数量 | 命令 | 运行依赖 |
|---|---|---|---|---|
| L1 契约黄金集 | `src/lib/contracts/golden-fixtures.ts` + `src/lib/contracts/golden.test.ts` | 25 | `pnpm golden`（或 `pnpm test`） | Node，无网络 |
| L2 编排黄金场景 | `src/lib/agents/golden.test.ts` | 7 | `pnpm golden`（或 `pnpm test`） | 内存 SQLite + Mock |
| L3 幂等 / 存储契约 | `src/lib/idempotency.test.ts` + `src/lib/store/store.test.ts` | 4 + 2 | `pnpm golden` / `pnpm test` | SQLite + PGlite（WASM 真实 PG 引擎；契约含 jobs / run_events / rate_limits / wallets / credit_ledger） |
| L3.5 基础设施单测 | `src/lib/rate-limit.test.ts` / `cache.test.ts` / `apm.test.ts` / `jobs/worker.test.ts` | 10 | `pnpm test` | 内存 SQLite + Mock；无网络（ADR-003） |
| L3.6 商业化计费单测 | `src/lib/billing/billing.test.ts` | 6 | `pnpm test` | 内存 SQLite + Mock Provider（ADR-004） |
| L4 HTTP 黄金链路 | `scripts/smoke.mjs` | 24 | `pnpm smoke` | mock 模式服务（SQLite / Postgres 两端均跑） |
| L5 浏览器 E2E | `scripts/e2e.mjs` | 23 | `pnpm e2e` | mock 模式服务 + 本机 Chrome / Edge |
| L6 生成质量活体评测 | `scripts/eval.mjs` + `docs/eval/prompts.json` | 10 | `pnpm eval` | live 模型 + 浏览器 + 服务 |
| L7 真实模型自检 | `scripts/live-check.mjs` | 1 条链路（`--edit` 含迭代） | `pnpm check:live --edit` | live 模型 + 服务 |

> `pnpm golden` 是 L1–L3 的快速确定性门禁（36 项，约 0.3s），无需起服务；`pnpm test` = 全部单测（129 项，含 `pnpm golden` 的 36 项 + L3.5 基础设施 10 项 + L3.6 商业化计费 6 项 + 原有 77 项）。

## 2. 用例明细

### 2.1 L1 · 契约黄金集（25 项，fixture 版本 = 1）

**Triage 解析**（`parseTriage`）：

| 用例 ID | 场景 | 输入要点 | 期望结果 |
|---|---|---|---|
| `TRIAGE-01-complex-fenced` | 复杂需求 + ```json 围栏 | 4 个角色（含非法 `hacker`）、skipped 含重复 `bob` 与非法 `iris` | `complexity=complex`；roles=`[emma,bob,alex]`；skipped=`[bob]`（非法角色被过滤）；summary 保留 |
| `TRIAGE-02-standard-missing-required` | 缺必备角色 | 只给了 `bob` | 自动补齐 `emma` / `alex`；`complexity=standard`；默认 summary |
| `TRIAGE-03-invalid-fallback` | 非 JSON 输出 | `not json at all` | 兜底：`simple`、`[emma,alex]`、默认摘要 |
| `TRIAGE-04-invalid-complexity-fallback` | 非法 complexity | `weird` + 仅 `alex` | `complexity` 归一为 `simple`；roles=`[emma,alex]` |

**Plan 解析**（`parsePlan`）：

| 用例 ID | 场景 | 输入要点 | 期望结果 |
|---|---|---|---|
| `PLAN-01-fenced-valid` | 围栏 JSON + 脏数据 | features 含非字符串 `2` 与空白包裹项 | title/summary 归一；features=`[记一笔, 按月统计]`；interactions 保留 |
| `PLAN-02-malformed-fallback` | 非法输出兜底 | `我不知道怎么规划`，prompt=`做一个记账本，可以记录收支` | 标题去前缀兜底为 `记账本`；summary=prompt 前 40 字；features / interactions 为空 |
| `PLAN-03-bounds-truncation` | 字段上限截断 | title 30 字、summary 70 字、features 8 项、interactions 7 项 | title→20 字、summary→60 字、features→前 6 项、interactions→前 5 项 |

**Blueprint 解析**（`parseBlueprint`）：

| 用例 ID | 场景 | 期望结果 |
|---|---|---|
| `BLUEPRINT-01-valid` | 合法蓝图（fields 含非字符串，techNotes 含非字符串） | pages / dataModel / interactions / techNotes 归一（过滤非字符串） |
| `BLUEPRINT-02-empty-object` | `{}` | 返回 `null`（丢弃蓝图，不阻塞构建） |
| `BLUEPRINT-03-invalid` | `oops` | 返回 `null` |

**计划编辑输入校验**（`validatePlanInput`）：

| 用例 ID | 场景 | 期望结果 |
|---|---|---|
| `PLANEDIT-01-trim-and-filter` | 标题 / 摘要带空格、features 含空串 | trim + 过滤空串 |
| `PLANEDIT-02-title-only` | 仅给标题 | summary 回退为标题；features / interactions 为空数组 |
| `PLANEDIT-03-empty-object` | `{}` | `null` |
| `PLANEDIT-04-not-object` | `"nope"` | `null` |

**产物契约校验**（`validateHtmlStatic`，9 项 + 截断检测）：

| 用例 ID | 场景 | 期望结果（`ok` / issues） |
|---|---|---|
| `VERIFY-01-valid` | 基准合格应用（≥1.5KB、inline script、2 button + 1 input、无 TODO） | `true` / `[]` |
| `VERIFY-02-missing-viewport-autofill` | 删除 viewport meta | `true` / `[]`，归一化结果自动补齐 `name="viewport"` |
| `VERIFY-03-not-html` | `hello world` | `false` / `INVALID_HTML(blocker)`，归一化结果 `null` |
| `VERIFY-04-external-script` | 注入 `<script src="https://…">` | `false` / `EXTERNAL_SCRIPT(blocker)` |
| `VERIFY-05-external-style` | 注入外部 `<link href="https://…">` | `false` / `EXTERNAL_STYLE(blocker)` |
| `VERIFY-06-no-script` | 删除全部 `<script>` | `false` / `NO_SCRIPT(blocker)` |
| `VERIFY-07-too-small` | 完整但 <1.5KB 的文档 | `false` / `TOO_SMALL(blocker)` |
| `VERIFY-08-warnings-not-blocking` | 删掉控件 + 加入 `TODO` | `true` / `FEW_CONTROLS(warning)` + `PLACEHOLDER(warning)`（不拦截） |
| `VERIFY-09-too-large-warning` | 正文填充到 >80KB | `true` / `TOO_LARGE(warning)` |
| `VERIFY-10-fenced-extraction` | ```html 围栏包裹基准文档 | `true` / `[]`，抽取到完整文档 |

**契约版本门禁**：`CONTRACT-00` 断言 `GOLDEN_FIXTURES_VERSION = 1`；破坏性契约变更必须升版本并同步 ADR-002。

### 2.2 L2 · 编排黄金场景（7 项，内存 SQLite + Mock / 脚本化 Provider）

| 用例 ID | 场景 | 输入 / 前置 | 期望结果 |
|---|---|---|---|
| `ORCH-01` | fast 模式直通 | `mode=fast`，Mock Provider | `plan_draft → plan_approved(auto) → delta → verify(static ok) → probe_request → done(verifying)`；计划 `approved` 落库；`probe ok` 后 `ready`、切 `current_version_id`；runs 含 `triage/plan/build/validate/probe` |
| `ORCH-02` | replan | review 停在 `awaiting_approval` → CAS `planning` → `runReplan` | 计划 v2 为 `draft`、v1 `superseded`、仍 `awaiting_approval`；事件含 `plan_draft` + `done(awaiting_approval)`；新 runId 的 `plan` run 落库 |
| `ORCH-03` | 静态校验失败 → 回灌修复成功 | 脚本化 Provider：第 1 次 build 返回坏产物，第 2 次返回合格产物 | 两次 `verify(static)`（先 `false` 后 `true`）；`probe_request`；版本数 1；validate runs 2 条（1 failed / 1 succeeded）；重试 LLM 调用记 `kind=heal` |
| `ORCH-04` | 静态校验重试耗尽 + 配额返还 | 脚本化 Provider 始终返回坏产物；先消耗配额（limit=1） | 事件 `error(RETRY_EXHAUSTED)` + `done(error)`；项目 `error` 且 `activeRunId=null`；无版本；validate 2 条均 failed；配额退还可再次消费 |
| `ORCH-05` | 自愈熔断保留旧版本 | 初始 ready(v1) → edit 注入 bug(v2) → 探测失败 → heal(v3) → 再探测失败 | 事件 `error(HEAL_BUDGET_EXHAUSTED)` + `done(ready)`；`current_version_id` 仍为 v1；消息含「已保留上一版本」；版本不增到 v4 |
| `ORCH-06` | 取消 + 配额返还 | 脚本化 Provider 在 triage 抛 `AbortError`；先消耗配额 | 事件 `error(CANCELLED)` + `done(error)`；项目 `error`、`activeRunId=null`；配额已返还 |
| `ORCH-07` | 手动修复闭环 | ready(v1) → 路由 CAS `healing` → `runManualHeal` → 再探测 ok | `heal(ok=true)` + `probe_request` + `done(verifying)`；heal 版本 `parent=v1`；探测 ok 后 `ready` 且 `current=heal` 版本 |

> 另有 `src/lib/agents/orchestrator.test.ts`（6 项）覆盖：review 规划、批准构建 + 探测 ok、迭代注入 bug → 自愈 → 复验、自愈熔断、失败收口 + 配额返还一次、快照与 runs 落库。

### 2.3 L3 · 幂等 / 存储契约

**幂等（`src/lib/idempotency.test.ts`，4 项）**：

| 用例 ID | 场景 | 期望结果 |
|---|---|---|
| `IDEM-01` | 无记录 lookup + hash 稳定性 | `proceed`；同参 hash 相同、异参不同 |
| `IDEM-02` | 占位后重放 / 冲突 | 同 hash → `replay`（status 200、`Idempotent-Replayed: 1`、body 一致）；不同 hash → `conflict`；重复 reserve → replay / conflict |
| `IDEM-03` | 失败回滚 | `release` 后同 key 可重新占位，记录 hash 更新为新请求 |
| `IDEM-04` | 并发同 key | 3 个并发 reserve 仅 1 个 `proceed`，其余 2 个 `replay` |

**存储共享契约（`src/lib/store/store.test.ts`，SQLite 内存库 + PGlite 真实 PG 引擎各跑一遍同一份断言）**：项目 CRUD / owner 与 seed 过滤 / CAS fencing（`status + active_run_id`）/ 消息 / 版本号与计划号唯一递增 / `runs` / 配额 hold-refund / 幂等 insert-delete / reaper 回收超时与过期计划 / `deleteProject` 级联删除 / `ping`；**ADR-003 基础设施**：jobs 入队-领取-心跳-取消-完成-终态、租约过期重领与超限置 failed、事件日志递增 id / afterId / runId 过滤 / prune、DB 限流桶累加与清理（SQLite + PGlite 双跑）。

### 2.3.1 L3.5 · 基础设施单测（10 项，ADR-003）

| 用例 ID | 场景 | 期望结果 |
|---|---|---|
| `RATE-01` | 每 IP 每小时超限 | 第 3 次拒绝、`retryAfterSec` 正确、其他 IP 不受影响、下一小时窗口恢复 |
| `RATE-02` | 全站每日上限 | 不同 IP 第 2 次触发「全站生成额度」拒绝，UTC 次日恢复 |
| `CACHE-01` | TTL 过期 / LRU 淘汰 | 到期失效、`ttl<=0` 不写入、容量满淘汰最久未使用项 |
| `CACHE-02` | `getOrSet` 并发 miss | 同 key 并发只触发 1 次 loader（防击穿），后续命中缓存 |
| `CACHE-03` | ETag 生成 | 内容相同稳定、不同内容变化、格式为 40 位 sha1 |
| `APM-01` | OTLP payload 结构 | traceId 复用 runId（32 hex）、属性类型（string/int/double/bool）、undefined 丢弃、error 状态码 2 |
| `APM-02` | `normalizeTraceId` / no-op | 非法输入哈希为 32 hex；未配置 endpoint 时 startSpan/withSpan 零副作用且保持返回值 / 异常透传 |
| `QUEUE-01` | worker 执行 + 事件流 | planning job 执行成功、事件落 `run_events` 且顺序正确、SSE 回放帧含 `id:`/`data:`、`afterId` 续传只返回后续事件 |
| `QUEUE-02` | 入队后取消 | `cancel_requested` 作业被领取后走取消收口：`error(CANCELLED)` / `done(error)`、配额返还、job=cancelled |
| `QUEUE-03` | 运行中取消 | 慢 Provider 运行中被 `cancelRunInProcess` abort：job=cancelled、`error(CANCELLED)` / `done`、配额返还 |

### 2.3.2 L3.6 · 商业化计费单测（6 项，ADR-004）

| 用例 ID | 场景 | 期望结果 |
|---|---|---|
| `PRICING-01` | token→积分换算 / hold 预估 / 套餐 | `ceil(tokens/unit)` 边界（0/1/1000/1001）；planning 8、fast 32、build 24、edit 16、probe 8、heal 16；env 覆盖生效；套餐 id 唯一且正价 |
| `RECHARGE-01` | 充值码校验（Mock Provider） | 错误码 → `invalid_code` 且余额 0；不存在套餐 → `invalid_package`；正确 `ADMIN_TOKEN` → 按套餐入账、流水 `recharge`、meta 不含充值码 |
| `LEDGER-01` | 余额 0 禁止冻结 / 幂等 / 不足 | 余额 0 `holdCredits` 拒绝且无流水；充值后可冻结；同 runId 重复冻结不二次扣；余额低于预估时不生效 |
| `SETTLE-01` | worker 收口结算与取消退回 | planning job 成功后按 `runs` 实际 tokens 扣除并退差额（settle 流水/`meta.actual`/`tokens` 正确）；取消的 job 全额退回 hold |
| `REAPER-01` | 非终态超时回收 | reaper 回收 `building` 项目时按 `active_run_id` 全额退回 hold |
| `IDEMPOTENT-01` | settle / refund 幂等 | 同 runId 已 settle 后再 settle / refund 均返回 null，余额不变 |

### 2.4 L4 · HTTP 黄金链路（`scripts/smoke.mjs`，24 项，mock 模式）

| 用例 | 断言要点 |
|---|---|
| SMK-01 | `/api/health/live` + `/ready`（db / llm 信息）+ `/api/health` 别名均为 ok |
| SMK-02 | 首页 `GET /` 200 |
| SMK-02b | 计费准入：新 owner 余额 0 → `POST /projects` 402 `INSUFFICIENT_CREDITS` |
| SMK-02c | 充值：错误充值码 401 `UNAUTHENTICATED`；`ADMIN_TOKEN` 校验通过 → 按套餐入账（余额 +100）并记 `recharge` 流水 |
| SMK-03 | `POST /projects`（review）：SSE `project → stage → triage → plan_draft → done(awaiting_approval)`；events 带 `v/ts` 封套 |
| SMK-04 | `Idempotency-Key` 同键同 body 重放首次响应（`Idempotent-Replayed: 1`）；不同 body → 409 `IDEMPOTENCY_CONFLICT` |
| SMK-05 | 详情：`awaiting_approval`、`plans(draft)`、runs 含 `triage` / `plan` 且 `prompt_version` 正确 |
| SMK-05b | SSE 断线续传：`GET /api/projects/:id/events?after=0`（带 `Last-Event-ID: 0`）回放本轮持久化事件 `project / triage / plan_draft / done(awaiting_approval)` |
| SMK-06 | `/plan` 非法 action 400；跨 owner 404；`edit` 批准：`plan_approved(edited) → delta → verify(static ok) → probe_request → done(verifying)` |
| SMK-07 | `POST /plan` Idempotency-Key 重放首次响应 |
| SMK-08 | `/probe` 错误 versionId 409；`ok` → `verify(probe ok) → version → done(ready)` 并切 current |
| SMK-09 | `raw`：`bridge=1` 注入 bridge、`bridge=0` 干净；`/p/:slug` 200 |
| SMK-10 | `/publish` pinned 固定当前版本 |
| SMK-11 | `/messages` 迭代生成 v2 → `verifying` + `probe_request`（v2 `kind=edit`、`parent=v1`、含注入 bug） |
| SMK-12 | `/probe` 报 runtime-error → Healer 自愈 v3（`kind=heal`、`parent=v2`、已移除 bug）→ 再次 `probe_request` |
| SMK-13 | 再次 probe ok → ready、`current=v3`；pinned 发布仍指 v1 |
| SMK-14 | `/heal` 对 heal 版本 / 已有 heal 记录 → 409 熔断 |
| SMK-15 | `/rollback` 切回 v1 且历史保留；`/publish latest` 恢复跟随 current |
| SMK-16 | 失败请求（409）不占用幂等键，同 key 重试仍 409 |
| SMK-17 | `/heal` 手动修复：ready → healing → 静态校验 → probe_request → probe ok → ready，current 切到 heal 版本 |
| SMK-18 | `/api/admin/runs`：无 token 401；有 token 返回 summary（P50/P95/P99 / TTFT / 成本 / 失败 Top）+ runs |
| SMK-19 | 错误信封：400 `INVALID_ARGUMENT` / 404 `NOT_FOUND`，含 `code + retryable + traceId` |
| SMK-20 | 种子项目：`fast` 模式 → probe ok → ready，并出现在 Gallery |
| SMK-21 | `DELETE /projects/:id`：种子项目非 owner 不可删除（404，项目保留） |

> Postgres 端验证：`pnpm pg:test-server` + `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5433/postgres` + `PG_POOL_MAX=1`，同一份 smoke 24 项通过。

### 2.5 L5 · 浏览器 E2E（`scripts/e2e.mjs`，23 项，mock 模式 + 本机 Chrome/Edge）

| # | 用例 | 级别 |
|---|---|---|
| E2E-01 | 首页渲染（模式选择：计划确认 / 一步直达） | P0 |
| E2E-01b | 商业化 Phase 1：`/billing` 余额 0 → 错误充值码报错 → `ADMIN_TOKEN` 充值到账并记流水 | P0 |
| E2E-02 | 生成（review）：Mike 分诊 → Emma 计划 → 停留在计划审批卡 | P0 |
| E2E-03 | 编辑计划并批准 → 构建 → 运行时自检 → ready；跨 origin 隔离 / localStorage / 交互正常 | P0 |
| E2E-04 | 体验链路：LaunchSequence → PlanCard → StageRail → BuildSketch → ProbeHud → 预览揭晓 | P0 |
| E2E-05 | 消息 hover 操作：再编辑回填输入框（复制按钮同步提供） | P1 |
| E2E-06 | 刷新页面：应用数据与项目数据都持久化 | P0 |
| E2E-07 | 对话迭代注入 bug → 探测捕获 runtime-error → Healer 自愈 v3 → 再探测 ready | P0 |
| E2E-08 | 自愈叙事：HealCard 修复中 → 已修复（`data-phase=healed`） | P0 |
| E2E-09 | Heal 修复明细：已修复卡 → 版本 diff 弹窗（修复前问题 + 行级差异） | P1 |
| E2E-10 | 建议条：上下文「对比上一版本」→ 版本 diff 弹窗 | P1 |
| E2E-11 | 版本胶片 hover 预览浮窗（缩略 iframe + 元数据） | P1 |
| E2E-12 | 版本时间线：预览历史版本 → 恢复为当前版本（历史保留） | P0 |
| E2E-13 | 取消链路：停止生成 → AbortSignal 中断 → 取消 toast（含配额返还提示）+ 历史版本保留 | P1 |
| E2E-14 | 发布弹层：分享卡（标题 / slug / 缩略 iframe）+ 复制反馈动画 | P1 |
| E2E-15 | 发布：切换固定版本 → `/p/[slug]` 新页面可打开并渲染 | P0 |
| E2E-16 | 发布反馈：成功 toast 出现（轻量粒子按 reduced-motion / 低端设备门控） | P1 |
| E2E-17 | 查看源码弹窗：展示完整 HTML | P0 |
| E2E-18 | 线上运维台 `/admin`：ADMIN_TOKEN 鉴权 + summary + runs 明细 | P0 |
| E2E-19 | 移动端：协作 / 预览切换 + 版本抽屉 | P1 |
| E2E-20 | 移动端视口（390px）：首页与项目页均无横向溢出 | P0 |
| E2E-21 | reduced-motion：星尘静止（`data-reduced=true`），历史恢复不播放揭晓 | P1 |
| E2E-22 | 无控制台错误 / 无未捕获异常 / 无 hydration 警告 | P0 |

### 2.6 L6 · 生成质量活体评测（`docs/eval/prompts.json`，10 条）

| 用例 ID | prompt 主题 | 类别 |
|---|---|---|
| EVAL-01 `todo` | 极简分类待办（分类 / 筛选 / 进度） | 工具类 |
| EVAL-02 `ledger` | 极简记账本（收支 + 分类统计） | 工具类 |
| EVAL-03 `pomodoro` | 番茄钟（计时 + 完成计数） | 交互类 |
| EVAL-04 `poll` | 团队投票器（选项 + 得票进度条） | 交互类 |
| EVAL-05 `portfolio` | 个人作品集（简介 / 技能 / 项目卡片） | 内容类 |
| EVAL-06 `habit` | 习惯打卡（连续天数） | 工具类 |
| EVAL-07 `converter` | 单位换算（长度 / 重量 / 温度） | 工具类 |
| EVAL-08 `survey` | 简易问卷（单选 / 多选 / 文本 + 汇总） | 交互类 |
| EVAL-09 `dashboard` | 销售数据看板（指标 + 分类占比图表） | 易截断 / 易出运行时错误 |
| EVAL-10 `memory` | 记忆翻牌小游戏（步数 / 用时 / 成绩） | 交互类 |

验收口径（完整定义见立项文档 §2 SLO / §8）：可运行率 ≥ 95%（最终 ready）；记录静态重试率、自愈触发率 / 成功率、构建 TTFT、端到端与构建 P50/P95、tokens / 成本估算；报告落盘 `docs/eval/report-<date>.md`。当前记录：基线 10/10、自愈 1 触发 1 成功；调优后 dashboard/todo/ledger 3/3 一次通过（[基线](eval/report-2026-12-21-live-baseline.md) · [调优复测](eval/report-2026-12-21-live-tuned.md)）。

## 3. 发版 / 提交门禁（DoD）

1. **静态与黄金集（无需服务）**：`pnpm typecheck && pnpm lint && pnpm format:check && pnpm golden && pnpm test && pnpm build` 全绿；
2. **HTTP 黄金链路**：起 mock 服务 → `pnpm smoke`（24 项）全过；存储层改动另用 `pg:test-server` + `DATABASE_URL` 在 Postgres 端复跑；
3. **浏览器 E2E**：`pnpm e2e`（23 项）全过；
4. **真实模型**：提示词 / 模型 / 校验策略改动 → `pnpm eval`（可运行率 ≥ 95%，产出报告）；端点 / 环境变量改动 → `pnpm check:live --edit`；
5. 任一 **P0** 黄金用例失败 = 阻断提交 / 发布；P1 用例失败需记录原因与修复计划。

## 4. 最近一次运行证据（2026-12-22，mock + SQLite 隔离库）

| 命令 | 结果 |
|---|---|
| `pnpm golden` | ✅ 36 / 36（契约 25 + 编排 7 + 幂等 4） |
| `pnpm test` | ✅ 129 / 129（含 golden 36 + 基础设施单测 10 + 商业化计费 6） |
| `pnpm typecheck` / `pnpm build` / `pnpm lint` / `pnpm format:check` | ✅ |
| `pnpm smoke`（mock，SQLite，计费准入 402 / 充值码 + 队列 worker + 事件回放） | ✅ 24 / 24 |
| `pnpm smoke`（mock，Postgres / PGlite，`PG_POOL_MAX=1`） | ✅ 24 / 24 |
| `pnpm e2e` | ✅ 23 / 23（含 /billing 充值校验；取消链路走 `/cancel`） |
| `pnpm eval`（live） | 历史记录：基线 10/10（[报告](eval/report-2026-12-21-live-baseline.md)）；调优复测 3/3（[报告](eval/report-2026-12-21-live-tuned.md)）；本次未重跑（避免消耗真实模型额度） |
| `pnpm check:live --edit` | 历史记录见 README「验证」（本次未重跑） |

## 5. 维护规则

- **编号不复用、只增不改**：新增场景追加新 ID；改变既有期望 = 破坏性契约变更，需升 `GOLDEN_FIXTURES_VERSION` 并按 ADR-002 记录。
- **每条用例必须绑定自动化**：能确定性断言的进 L1–L3；需要真实浏览器的进 L5；需要真实模型的进 L6，不把 Live 评测当黄金集用。
- **新增功能先加黄金用例**：新状态 / 新事件 / 新错误码 / 新表列至少补一条 L1–L3 用例 + 对应 L4/L5 断言。
- **定期刷新证据**：每次发版更新 §4 的结果快照；eval 报告归档到 `docs/eval/`。
- **失败处理**：P0 失败优先修复；疑似 flaky 用例必须定位根因（禁止通过加重试掩盖），无法复现时降级为 P1 并注明。
