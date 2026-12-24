# Nucleus v1.0 · 黄金集测试用例（Golden Set）

> 上一篇：[05 Agent 架构](05-agent-architecture.md) · 下一篇：[07 Atoms 产品调研](07-atoms-product-research.md) · [文档索引](README.md)

> 固定、版本化、可重复执行的「输入 → 期望行为」用例集，覆盖可信主链路的核心承诺与高破坏性边界（契约 / 状态机 / 校验 / 探测自愈 / 幂等 / 权限 / 计费 / 可观测 / 埋点），作为提交与发版前的回归门禁。

![测试分层](diagrams/06-test-layers.svg)

*图：三层测试的分工与门禁；各层载体、数量与命令见下表。*

## 0. 黄金集 vs 活体评测

| | 黄金集（本文件） | 活体评测（`pnpm eval`） | 真实模型自检（`pnpm check:live`） |
|---|---|---|---|
| 判定 | **确定性断言**：解析 / 状态迁移 / 事件序 / 落库 / HTTP 状态 | 真实模型输出 + Playwright 运行时探测 | 真实端点连通与产物可用性 |
| 依赖 | 无网络、无 Key（内存 SQLite / Mock / 本机浏览器） | live 模型 + 浏览器 + 服务 | live 模型 + 服务 |
| 回答 | 「工程行为有没有被改坏」 | 「生成质量 / 自愈率 / 时延 / tokens 有没有退化」 | 「真实模型链路是否跑得通」 |
| 适用改动 | 任意提交（CI 门禁） | 提示词 / 模型 / 校验策略 / 路由改动 | 端点 / 模型 / 环境变量改动 |

## 1. 分层与运行命令

| 层 | 载体 | 数量 | 命令 |
|---|---|---|---|
| L1 契约黄金集 | `src/lib/contracts/golden.test.ts` + fixtures | 25 | `pnpm golden` / `pnpm test` |
| L2 编排黄金场景 | `src/lib/agents/golden.test.ts` | 7 | `pnpm golden` / `pnpm test` |
| L3 幂等 / 存储契约 | `src/lib/idempotency.test.ts` + `src/lib/store/store.test.ts` | 4 + 2 | `pnpm golden` / `pnpm test` |
| L3.5 基础设施单测 | `rate-limit / cache / apm / jobs/worker` 测试 | 10 | `pnpm test` |
| L3.6 商业化计费单测 | `src/lib/billing/billing.test.ts` | 6 | `pnpm test` |
| L3.7 埋点单测 | `src/lib/analytics/analytics.test.ts` | 3 | `pnpm test` |
| L3.8 多文件产物协议与构建单测 | `src/lib/artifact.test.ts` | 4 | `pnpm test` |
| L3.9 工程包导出单测 | `src/lib/zip.test.ts` + `src/lib/project-package.test.ts` | 4 + 4 | `pnpm test` |
| L3.10 布局几何判定单测 | `src/lib/layout-check.test.ts`（另含 `orchestrator.test.ts` 的布局 blocker 自愈场景） | 10 + 1 | `pnpm test` |
| L3.11 服务端沙箱验收单测 | `src/lib/sandbox/sandbox.test.ts`（另含 `orchestrator.test.ts` 验收落库场景、`view/workspace.test.ts` 的 `stage=server` 归约） | 8 + 1 + 1 | `pnpm test` |
| L4 HTTP 冒烟 | `scripts/smoke.mjs` | 27 | `pnpm smoke`（需 mock 服务） |
| L4.5 核心接口压测 | `scripts/perf-api.mjs` | 9 场景 · 784 请求 | `pnpm perf:api`（需 mock 服务） |
| L4.6 Web 端性能验收 | `scripts/perf-web.mjs` | 8 项检查 | `pnpm perf:web`（需 mock 服务 + 本机 Chrome/Edge） |
| L4.7 多文件产物验收 | `scripts/check-multifile.mjs` | 10 | `pnpm check:multifile`（需以 `MOCK_PROJECT_FILES=1` + 独立 `DATABASE_PATH` 起实例；CI 跑在 3001） |
| L5 浏览器 E2E | `scripts/e2e.mjs` | 25 | `pnpm e2e`（需 mock 服务 + 本机 Chrome/Edge） |
| L6 活体评测 | `scripts/eval.mjs` + `docs/eval/prompts.json` | 10 | `pnpm eval` |
| L7 真实模型自检 | `scripts/live-check.mjs` | 1 条链路（`--edit` 含迭代） | `pnpm check:live --edit` |

> `pnpm golden` 是 L1–L3 的快速确定性门禁（36 项，无网络、无需起服务）；`pnpm test` 共 185 项（含 `pnpm golden` 36 项 + L3.5 10 项 + L3.6 6 项 + L3.7 3 项 + L3.8 4 项 + L3.9 8 项 + L3.10 11 项 + 其余模块单测）。

## 2. 确定性黄金集（L1–L3）

### L1 · 契约黄金集（25 项，`GOLDEN_FIXTURES_VERSION = 1`）

| 组 | 覆盖 | 要点 |
|---|---|---|
| Triage（4） | `parseTriage` | 围栏 JSON / 非法角色过滤；缺角色自动补齐 `emma/alex`；非 JSON 与非法规复杂度兜底 `simple` |
| Plan（3） | `parsePlan` | 字段归一与脏数据过滤；非法输出按需求首句兜底；title 20 / summary 60 / features 6 / interactions 5 上限截断 |
| Blueprint（3） | `parseBlueprint` | 字段归一；空对象 / 非法输出返回 `null`（丢弃蓝图不阻塞构建） |
| PlanEdit（4） | `validatePlanInput` | trim / 过滤空串；仅标题时 summary 回退；空对象 / 非对象返回 `null` |
| 静态校验（10） | `validateHtmlStatic` + 抽取 | 合格 / 缺 viewport 自动补齐 / 非 HTML / 外链脚本 / 外链样式 / 无脚本 / 过小 / 仅 warning 不拦截 / 过大 warning / 代码围栏抽取 |
| 版本门禁（1） | `CONTRACT-00` | 断言 fixture 版本 = 1；破坏性契约变更需升版本并同步 ADR-002 |

### L2 · 编排黄金场景（7 项，内存 SQLite + Mock / 脚本化 Provider）

| ID | 场景 | 期望 |
|---|---|---|
| `ORCH-01` | fast 模式直通 | `plan_draft → plan_approved(auto) → delta → verify(static ok) → probe_request → done(verifying)`；probe ok 后 ready 并切 current；runs 含 triage/plan/build/validate/probe |
| `ORCH-02` | replan | 计划 v2 draft、v1 superseded，仍 `awaiting_approval`；新 runId 的 plan run 落库 |
| `ORCH-03` | 静态校验失败 → 回灌修复成功 | 两次 `verify(static)`（false → true）；版本仅 1 个；validate runs 2 条（1 failed / 1 succeeded） |
| `ORCH-04` | 静态重试耗尽 + 配额返还 | `error(RETRY_EXHAUSTED)` + `done(error)`；项目 error、activeRunId=null；无版本；配额可再次消费 |
| `ORCH-05` | 自愈熔断保留旧版本 | `error(HEAL_BUDGET_EXHAUSTED)` + `done(ready)`；current 仍为旧版本；版本不增到第 4 个 |
| `ORCH-06` | 取消 + 配额返还 | 脚本化 Provider 抛 `AbortError` → `error(CANCELLED)` + `done(error)`；项目 error、配额返还 |
| `ORCH-07` | 手动修复闭环 | ready → healing → `runManualHeal` → 新版本（parent=旧版本）→ 探测 ok → ready |

> `src/lib/agents/orchestrator.test.ts` 另覆盖 review 规划、批准构建 + 探测 ok、迭代注入 bug → 自愈 → 复验、熔断、失败收口返还一次、快照与 runs 落库。`src/lib/agents/retry.test.ts` 覆盖 `/retry` 的 `decideRetry` 纯函数（approved / edited → build；draft / expired / 缺计划 / 空计划 → planning）；完整链路由 smoke L4 的 `/retry` 用例守。

### L3 · 幂等、存储与基础设施

- **幂等**（4 项）：无记录 lookup + hash 稳定；占位后重放（`Idempotent-Replayed: 1`）/ 冲突；失败 release 后可重新占位；并发同 key 仅 1 个 proceed。
- **存储共享契约**（SQLite 内存库 + PGlite 真实 PG 引擎跑同一套断言）：项目 CRUD / owner 与 seed 过滤 / CAS fencing / 消息 / 版本号与计划号唯一递增 / runs / `getLatestRunId`（最近一次运行 traceId，无 runs 为 null）/ 配额 hold-refund / 幂等占位与回滚 / reaper 回收超时与过期计划 / 级联删除 / `ping`；基础设施 `jobs` 入队-领取-心跳-取消-完成、租约过期重领与超限 failed、`run_events` 递增 id / after / runId 过滤 / prune、`rate_limits` 原子累加与清理；`wallets / credit_ledger` 原子记账与幂等；`analytics_events` 消费 token 动作 PV/UV 聚合（今日 / 区间 / 累计、跨动作去重合计、actions 白名单过滤、空动作列表）、默认 UTC dayKey、prune。
- **运行链路摘要单测**（`src/lib/debug/trace.test.ts`）：`summarizeProjectTraces` 按 runId 聚合（时间倒序 / startedAt·endedAt / calls / kinds / limit）与 `traceActionLabel` 动作标签；详情接口 `traces` 与项目列表 `latestTraceIds` 由 smoke / E2E 覆盖。
- **基础设施单测**（10 项，ADR-003）：`rate-limit`（IP 小时 / 全站日窗口与 `Retry-After`）、`cache`（TTL / LRU / 并发 `getOrSet` / ETag）、`apm`（OTLP payload、traceId 复用 runId、未配置 no-op）、`jobs/worker`（执行 + 事件流回放、`afterId` 续传、入队取消、运行中 abort 取消）。
- **商业化计费单测**（6 项，ADR-004）：`token→积分` 换算与各动作 hold 预估；Mock 充值码（错误码 / 套餐 / 正确 `ADMIN_TOKEN` 入账且不落码）；余额 0 禁止冻结与同 runId 幂等；worker 收口结算 / 取消全额退回；reaper 回收退回 hold；settle / refund 幂等。
- **埋点单测**（3 项，ADR-005）：分析时区自然日 / 区间起始日 / 5 类动作清单；报告聚合（固定动作顺序、无数据补 0、合计透传）；`recordTokenAction` → 报告端到端（SQLite，种子跳过、非白名单事件过滤、保留期默认值）。
- **多文件产物协议与构建单测**（4 项，`src/lib/artifact.test.ts`）：project 围栏抽取 + 扩展名 / index 路径解析 + 入口脚本抽取（外链脚本返回 null）；模型写 `</file>` / `</file:路径>` 收尾标记时不混入源码；带收尾标记的工程仍可 esbuild 构建并通过 `validateArtifactStatic`；产物源码里的 `$&` / `$1` 不被 `String.replace` 展开（否则会把入口 `<script src>` 混进交付文档）。
- **布局几何判定单测**（11 项，`src/lib/layout-check.test.ts` 10 项 + `src/lib/agents/orchestrator.test.ts` 自愈场景 1 项）：叠层位移漏算 gap → `LAYOUT_MISALIGNED`（blocker，消息含实测最大偏移与列间距）；逐格对齐 / 2px 内溢出噪声 / 尺寸不匹配的角标 / 非等宽阵列 / 视口未就绪 → 均不误报；文档横向溢出 → `LAYOUT_OVERFLOW`；控件跑到版面外 → `CONTROL_OFFSCREEN`；同行等宽元素间距不均 → 只有 warning；布局 blocker 的 `issueFixHints` 含 `calc(col * (100% + var(--gap)))` 等可执行指引；探测报 `LAYOUT_MISALIGNED` blocker 时 orchestrator 走自愈并产出 `heal` 版本（沿用 ≤1 次/版本熔断）。：`crc32` 与 `zlib.crc32` 一致、zip 条目与内容往返（含中文与目录名）、空输入仍是合法 zip、文件名清理；`ensureModuleEntry` 只补一次 `type="module"`；React 工程导出目录含 `package.json / vite.config.ts / tsconfig.json / README.md / preview.html` 且依赖声明正确；原生 JS 工程不引 React 依赖、不生成 tsconfig；zip 命名清理。导出包在 Windows `Expand-Archive` 解包后 `npm install && npm run build` 实测通过。

- **工程包导出单测**（8 项，`src/lib/zip.test.ts` + `src/lib/project-package.test.ts`）：`crc32` 与 `zlib.crc32` 一致、zip 条目与内容往返（含中文与目录名）、空输入仍是合法 zip、文件名清理；`ensureModuleEntry` 只补一次 `type="module"`；React 工程导出目录含 `package.json / vite.config.ts / tsconfig.json / README.md / preview.html` 且依赖声明正确；原生 JS 工程不引 React 依赖、不生成 tsconfig；zip 命名清理。导出包在 Windows `Expand-Archive` 解包后 `npm install && npm run build` 实测通过。

## 3. HTTP 冒烟（L4 · `pnpm smoke`，27 项）

覆盖：health live/ready/别名；首页 200；余额 0 → 402 `INSUFFICIENT_CREDITS`；充值码错误 401 / 正确入账与 `recharge` 流水；创建（review）SSE 事件序与 `v/ts` 封套；`Idempotency-Key` 重放 / 冲突；详情 plans + runs；SSE 事件回放（`Last-Event-ID` / `after`）；计划 edit / approve / replan；`/probe` ok 切 current；`raw` bridge=1/0 与发布页 `/p/:slug`；`/publish` pinned / latest；`/messages` 迭代生成 v2；`/probe` runtime-error → Healer 自愈 v3 并移除 bug；自愈熔断 409；`/rollback` 保留历史；失败请求不占用幂等键；手动修复闭环；`/retry` 失败重试（取消→error→按已批准计划重试构建→ready；非 error 409 / 不存在 404）；`/api/admin/runs` 鉴权 + summary + runs；`GET /api/admin/analytics`（401 鉴权 / 固定 5 类消费 token 动作 / planning·build·edit·heal 的 PV·UV 均被记录 / 合计）；统一错误信封（400/404 + traceId）；种子项目（fast + probe ok）进入 Gallery；种子项目跨 owner 删除 404；项目重命名（PATCH owner / 长度 / 空白归一）与删除（DELETE 列表移除）。SQLite 与 Postgres（`pnpm pg:test-server` + `DATABASE_URL` + `PG_POOL_MAX=1`）两端均通过。

## 4. 浏览器 E2E（L5 · `pnpm e2e`，25 项）

覆盖：首页渲染；`/billing` 余额 0 → 错误充值码 → 充值到账与流水；生成（review）停在审批卡；编辑计划批准 → 构建 → 客户端探测 → ready + 跨 origin 隔离 / localStorage / 交互；体验链路（LaunchSequence → PlanCard → StageRail → BuildSketch → ProbeHud → 预览揭晓）；消息 hover 再编辑；刷新持久化；注入 bug → 探测捕获 → Healer 自愈 v3 → 复验 ready；HealCard 修复中 / 已修复；Heal 修复明细 diff；建议条版本对比；版本胶片 hover 预览；版本预览与恢复（历史保留）；取消链路（AbortSignal + 取消 toast 含返还提示 + 旧版本保留）；发布分享卡；发布 pinned 与 `/p/[slug]`；发布 toast / 粒子；查看源码；`/admin` 鉴权 + summary + runs；`/admin` Token 消耗动作 PV/UV 表（规划 / 构建 / 迭代 / 修复今日 PV·UV 实时可见，5 类动作行 + 合计）；traceId 入口（详情页顶部「运行链路」弹窗：完整 traceId / 动作标签 / 复制 / Trace 调试链接；项目列表卡片最近链路复制 / 调试入口）；移动端协作 / 预览切换 + 版本抽屉；390px 首页 / 项目页无横向溢出；reduced-motion 星尘静止与历史恢复无揭晓；全程无控制台错误 / 未捕获异常 / hydration 警告。

## 5. 活体评测（L6 · 10 条 prompts）

`todo`（分类待办）、`ledger`（记账）、`pomodoro`（番茄钟）、`poll`（投票器）、`portfolio`（作品集）、`habit`（习惯打卡）、`converter`（单位换算）、`survey`（问卷）、`dashboard`（销售看板，易截断 / 易运行时错误）、`memory`（翻牌游戏）。验收口径：可运行率 ≥ 95%；记录静态重试率、自愈触发率 / 成功率、构建 TTFT、端到端与构建 P50/P95、tokens / 成本估算。当前记录：基线 10/10、自愈 1 触发 1 成功；调优后 dashboard/todo/ledger 3/3 一次通过（[基线](eval/report-2026-12-21-live-baseline.md) · [复测](eval/report-2026-12-21-live-tuned.md)）。

## 6. 发版 / 提交门禁

1. **静态与黄金集**：`pnpm typecheck && pnpm lint && pnpm format:check && pnpm golden && pnpm test && pnpm build` 全绿；
2. **HTTP 冒烟**：mock 服务下 `pnpm smoke`（27 项）全过；存储层改动用 `pg:test-server` + `DATABASE_URL` 在 Postgres 端复跑；
3. **核心接口压测**：mock 服务下 `pnpm perf:api`（9 场景 · 784 请求，P95 与错误率门禁）全过；CI 已接入；
4. **Web 端性能验收**：mock 服务下 `pnpm perf:web`（8 项检查：TTFB / FCP / LCP / CLS、长任务、rAF、交互响应、移动端无溢出、reduced-motion）全过；CI 已接入；完整路径 / 慢网 / live 验收按 [上线收尾与性能专项](09-上线收尾与性能专项.md) 上线前执行；
5. **多文件产物验收**：以 `MOCK_PROJECT_FILES=1` + 独立 `DATABASE_PATH` 起实例跑 `pnpm check:multifile`（10 项：React 四件套契约、esbuild 内联产物无外链、edit / heal 保持多文件形态、发布可用）；默认单 HTML 契约由 L4 / L5 继续守住；
6. **后端沙箱验收**：默认 `SANDBOX_DRIVER=mock`（不权威）；在有 Chrome/Edge 的环境用 `SANDBOX_DRIVER=playwright` 跑一次真实链路，确认版本 `verify_json` 带 `verifiedBy=server`、`runs` 有 `kind=verify`；需要发布卡关时 `SANDBOX_STRICT=1`；
7. **浏览器 E2E**：`pnpm e2e`（25 项）全过；
8. **真实模型**：提示词 / 模型 / 校验策略改动 → 先升 `PROMPT_VERSION`（当前 `v1.1.3`）再 `pnpm eval`（可运行率 ≥ 95%）；端点 / 环境变量改动 → `pnpm check:live --edit`；
9. 任一 P0 用例失败 = 阻断提交 / 发布；P1 失败需记录原因与修复计划。

## 7. 最近一次运行证据（2026-12-24，mock + 隔离库；SQLite 与 Postgres/PGlite 双端）

| 命令 | 结果 |
|---|---|
| `pnpm golden` / `pnpm test` | ✅ 36 / 36；✅ 185 / 185 |
| `pnpm typecheck` / `pnpm build` / `pnpm lint` / `pnpm format:check` | ✅（lint 0 errors，24 条既有 React Hooks warnings） |
| `pnpm db:migrate` | ✅ SQLite 与 Postgres 均登记 `006_server_verify` |
| `pnpm smoke`（mock，SQLite；含计费准入 402、充值码、消费 token 动作 PV/UV 报告、重命名 / 删除、队列 worker、事件回放、`/retry` 失败重试） | ✅ 27 / 27 |
| `pnpm smoke`（mock，Postgres / PGlite，`PG_POOL_MAX=1`） | ✅ 27 / 27 |
| `pnpm check:multifile`（`MOCK_PROJECT_FILES=1` 独立实例） | ✅ 10 / 10（SQLite 独立库与 Postgres / PGlite 各一遍） |
| 导出的 zip 工程包（真实解包 + 构建） | ✅ Windows `Expand-Archive` 解包 → `npm install` → `npm run build` 通过（Vite 29 modules，`dist/` 产出 JS 224KB / CSS 0.77KB） |
| 布局探针（真实缺陷样本） | ✅ 对线上生成的 2048 工程（滑块位移漏算 gap）实测判定 `LAYOUT_MISALIGNED` blocker：390px 视口下错位 18px / 1280px 下 36px，与手量结果一致；Mock 模板与种子项目 0 命中（无误报） |
| 后端沙箱验收（ADR-006） | ✅ 单测 185 项含判定与降级语义（`sandbox.test.ts` 8 项 + orchestrator 验收落库 1 项 + reducer `stage=server` 1 项）；`store.test.ts` 双驱动 `verify_json` 契约；默认 `mock` 档不阻断既有链路（smoke 27 / e2e 25 / check:multifile 10 全过） |
| `pnpm e2e` | ✅ 25 / 25（取消链路走 `/cancel`；`/admin` 含 Token 消耗动作 PV/UV 表；含详情页运行链路弹窗与项目列表 traceId 入口）；`MOCK_PROJECT_FILES=1` 实例下 26 / 26（多出「源码弹窗导出 zip 工程包」断言） |
| `pnpm perf:api`（mock，SQLite 隔离库） | ✅ 9 / 9 场景 · 784 请求（健康 / raw 缓存 / 详情 / 事件回放 / admin / debug / probe 409） |
| `pnpm perf:web`（mock，SQLite 隔离库） | ✅ 8 / 8 项（首页 / 工作台 TTFB·FCP·LCP·CLS·长任务·rAF、发布交互、390px 无溢出、reduced-motion） |
| GitHub Actions CI | ✅ 全绿（含独立 3001 多文件实例的 Multi-file React artifact check） |
| `pnpm check:live --edit`（live，`qwen3.8-flash`，SQLite 隔离库，提示词 `v1.1.1`） | ✅ 通过：规划 2.7s → 构建 49.4s（firstDelta 628ms，tokens 1,093+7,678，产出 `index.html + src/App.tsx + src/index.css + src/main.tsx` 四件套、内联单页 732KB）→ probe → ready；迭代 47.0s（tokens 8,710+7,711）仍保持多文件工程 |
| `pnpm eval`（live，10 条） | 本轮未重跑（避免消耗额度）；历史记录见 [基线](eval/report-2026-12-21-live-baseline.md) 与 [调优复测](eval/report-2026-12-21-live-tuned.md)，上线前需按新提示词复跑一遍 |

## 8. 维护规则

- **编号不复用、只加不改**：新增场景追加新 ID；改变既有期望 = 破坏性契约变更，需升 `GOLDEN_FIXTURES_VERSION` 并按 ADR-002 记录。
- **每条用例绑定自动化**：确定性断言进 L1–L3；真实浏览器进 L5；真实模型进 L6，不把 live 评测当黄金集。
- **新增功能先加黄金用例**：新状态 / 事件 / 错误码 / 表列至少补一条 L1–L3 用例 + 对应 L4/L5 断言。
- **失败处理**：P0 优先修复；疑似 flaky 必须定位根因，禁止用重试掩盖。
