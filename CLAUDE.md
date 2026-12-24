# Nucleus（Atoms 风格 AI 应用生成原型）工程约定

## 项目定位
v1.0（可信主链路）：Mike 分诊 → Emma/Bob 计划 → 计划审批门 → Alex 构建 → 确定性校验 + 服务端沙箱运行验收（ADR-006）+ 客户端运行时 / 布局几何探测 → Healer 自愈 → 预览 / 迭代 / 回滚 / 发布 → runs 可观测。
契约与架构见 `docs/04-立项文档.md`、`docs/05-agent-architecture.md`、`docs/adr/ADR-001/002`。

## 技术栈（与本地参考工程对齐）
- Next.js 16.2.4（App Router, Turbopack）+ React 19 + TypeScript strict
- Tailwind v4（`@tailwindcss/postcss`，主题 token 定义在 `src/app/globals.css` 的 `@theme`）
- lucide-react 图标；无组件库；`clsx` + `tailwind-merge`（`cn()`）
- 存储：`src/lib/store/` 统一异步 `Store` 接口 → SQLite（`node:sqlite`，本地）或 PostgreSQL（`pg` Pool，`DATABASE_URL`）；`serverExternalPackages: ['pg']`
- LLM：OpenAI 兼容协议（`src/lib/llm/openai.ts`）+ 模型注册表（`src/lib/llm/models.ts`：`fast` / `coder` / `judge` / `research` 角色；未配置 `LLM_MODEL_FAST` 时 fast 回退 `LLM_MODEL`，默认单模型）。未显式配置时以 `DEFAULT_BASE_URL` / `DEFAULT_MODEL` 为准（SiliconFlow / `Qwen/Qwen3-Coder-480B-A35B-Instruct`），`.env.example` 的示例是 DeepSeek 直连；未填 `LLM_API_KEY`（且 `LLM_PROVIDER` 未强制 `openai`）时自动 Mock
- 测试：`node --test` 直接跑 `.ts`（相对导入带 `.ts` 扩展名；只用可擦除 TS 语法，不用 enum/namespace）；Postgres 契约用 `@electric-sql/pglite`
- 浏览器 E2E：`playwright-core` + 本机 Chrome/Edge（不下载浏览器）

## 常用命令
```bash
pnpm dev           # 开发（3000）
pnpm build && pnpm start
pnpm typecheck
pnpm lint          # ESLint（Next core-web-vitals + TypeScript + React Hooks）
pnpm format:check  # Prettier 格式校验（pnpm format 自动修复）
pnpm golden        # 黄金集 36 项（契约 fixtures 25 + 编排场景 7 + 幂等 4；确定性、无需服务；用例表见 docs/06-golden-test-cases.md）
pnpm test          # 单测 186 项（含黄金集 36 项 + 基础设施单测 10 项 + 商业化计费 6 项 + 埋点 3 项；契约 / 校验 / SQLite+Postgres 仓储 / orchestrator / 调试工具台含 trace / Web 性能调试 / Agent 体验视图层 / 队列 worker / billing / analytics）
pnpm smoke         # HTTP 冒烟 27 项（v1.0 主链路：计费准入 402 / 充值码 / 审批门 / 幂等 / probe / 自愈 / 手动修复 / 失败重试 /retry / 发布 / 权限 / 消费 token 动作 PV·UV 报告 / 项目重命名与删除 / SSE 事件回放）
pnpm check:multifile # 多文件产物验收 10 项（需以 MOCK_PROJECT_FILES=1 起独立实例并指定独立 DATABASE_PATH，默认打 3000 可用 BASE_URL 覆盖；CI 在 3001 独立 db 上跑）
pnpm perf:api      # 核心接口压测（mock 实例；9 场景 / 784 请求，P95 与错误率门禁；CI 验收流程已接入）
pnpm perf:web      # Web 端性能验收（mock 实例 + 本机 Chrome/Edge；8 项检查：TTFB/FCP/LCP/CLS、长任务、rAF、交互、390px、reduced-motion；CI 已接入）
pnpm e2e           # 浏览器 E2E 25 项（需 mock 模式服务在跑；含 /billing 充值、/admin 消费 token 动作 PV/UV 表（规划 / 构建 / 迭代 / 修复）、详情页运行链路弹窗 + 项目列表 traceId 复制/调试入口、体验链路 / P1：再编辑 / diff / hover 预览 / 取消链路 / 分享卡 / 移动端双视图 / reduced-motion）
pnpm worker        # 独立 worker 进程（与 Web 共用 Store；队列/租约/心跳/取消逻辑同内联 worker）
pnpm check:live    # 真实模型自检（--edit 加测迭代）
pnpm seed          # Gallery 种子项目（--force 追加）
pnpm clean:orphans # 清理 Windows 下 next dev 崩溃泄漏的孤儿 postcss worker（node.exe，低内存机器卡崩元凶；验证用 `next start` 临时实例跑完即杀，勿常驻 dev）
pnpm pg:test-server  # PGlite socket 服务（5433），验证 Postgres 驱动链路
pnpm fake:openai     # 假 OpenAI 流式端点（4010），验证 live HTTP 链路
pnpm db:migrate      # 显式迁移（读 .env.local/.env；有 DATABASE_URL/POSTGRES_URL → Postgres，否则 SQLite；生产禁止自动建表）
pnpm docs:feishu     # 导出带内嵌图片（PNG 截图 / SVG 示意图）的 Word(.docx) 到 docs/export/，供飞书「导入 Word」保留图片（相对路径 md 图片在飞书会丢）
```

## 目录职责
- `src/app/api/**`：Route Handler，只做参数校验 / 幂等与授权 / 限流与配额 / 取依赖 / 调 orchestrator / 返回 SSE，不写业务逻辑
- `src/lib/agents/orchestrator.ts`：唯一编排层（runPlanning / runBuild / runReplan / runEdit / runProbeResult / runManualHeal / finalizeFailure）；`src/lib/agents/retry.ts` 失败重试决策纯函数（`decideRetry`：approved/edited→build，否则→planning；供路由与 UI 共用，replan 强制走路由）；`src/lib/agents/registry.ts` 角色规格与工具白名单（`canUseTool`）；`src/lib/agents/runs.ts` 模型调用与 runs 落库（`callLLM` / `recordToolRun`）；`src/lib/contracts/` 契约解析与策略 + 黄金集 fixtures（`golden-fixtures.ts` / `golden.test.ts`）；`src/lib/verify.ts` 静态校验（`validateArtifactStatic` 按产物形态分流：```project 多文件工程先经构建再校验源码文件集，构建失败给 `BUILD_FAILED` blocker；单 HTML 沿用 `validateHtmlStatic`）；`src/lib/artifact.ts` 多文件产物协议（围栏解析 / 序列化 / 模块路径解析，纯函数）；`src/lib/build.ts` esbuild 内存打包（虚拟文件系统 + 裸导入指向本项目 `node_modules`，产出内联单 HTML；`esbuild` 必须在 `serverExternalPackages`，且只在真正打包产物时 `await import('esbuild')`，避免 dev 冷路径 fork 原生进程）；`next.config.ts` 的 `experimental.cpus` 开发默认 2（`NEXT_DEV_CPUS` 覆盖）、构建默认 4（`NEXT_BUILD_CPUS`）——本机内存紧张时 Turbopack 多 worker 会把提交内存打满导致页面挂死；`src/lib/templates/react.ts` 内置 React 四件套模板；`src/lib/reaper.ts` 超时回收；`src/lib/idempotency.ts` 幂等准入
- `src/lib/store/*`：唯一写 SQL 的地方（projects / plans / messages / versions / runs / quotas / idempotency_keys + 基础设施表 jobs / run_events / rate_limits + 商业化表 wallets / credit_ledger + 分析表 analytics_events；迁移版本 `006_server_verify`）。新增查询必须同时在 `sqlite.ts` 与 `pg.ts` 实现，并在 `store.test.ts` 的共享契约里覆盖；schema 变更走 `scripts/migrate.ts`（生产禁止自动建表）。运行时以 `autoSchema: false` 打开并校验 `schema_migrations` 版本，未迁移会直接报错。`getReadStore()` 只在配置 `DATABASE_READ_URL` 时返回只读副本（仅用于 `/api/admin/runs`、`/api/admin/analytics` 报表与 Gallery 种子列表，异常回退主库）；权威读写一律走 `getStore()`
- `src/lib/billing/*`：商业化 Phase 1（ADR-004）——`pricing.ts`（套餐 / token→积分换算 / 各类 hold 预估，env 可覆盖）、`providers.ts`（`PaymentProvider` 抽象 + Mock：`ADMIN_TOKEN` 作为充值码 timingSafeEqual 校验；Phase 2 接 Stripe）、`index.ts`（`holdCredits` / `settleRunCredits` / `refundRunCredits` / `rechargeAccount`，按 `runId` 幂等）。路由在准入时冻结 hold，worker 在 run 收口时结算/退回；reaper 回收超时也退回 hold。`/api/billing/summary` 与 `/api/billing/recharge` 及 `/billing` 页面（`BillingClient`）提供余额 / 充值 / 流水
- `src/lib/analytics/*`：消费 token 动作的 PV / UV 埋点（ADR-005 · 精简版）——`core.ts` 纯函数（`TOKEN_ACTIONS = planning / build / replan / edit / heal`、分析时区自然日默认 UTC+8、`buildActionReport`）；`index.ts` 服务端装配（`recordTokenAction` best-effort 写入；`getAnalyticsReport` 按动作聚合今日 / 区间 / 累计 PV·UV 与跨动作去重合计）。**纯服务端**：路由在准入成功后记录（`POST /projects` → planning，`/plan` approve/edit → build，`/plan` replan → replan，`/messages` → edit，`/heal` → heal），探测失败触发的自动自愈在 `orchestrator.runProbeResult` 开始 healing 时记 heal；无前端 SDK / 公开上报接口 / 页面浏览 / 漏斗事件，UV 复用匿名 owner cookie，种子项目（`owner='seed'`）跳过。`GET /api/admin/analytics?days=7`（`x-admin-token`）→ `/admin` 的 `AdminAnalytics` 只展示 5 类动作 PV/UV 表
- `src/lib/jobs/*`：持久化任务队列与 worker（ADR-003）——`worker.ts`（`claimJob` + 租约/心跳/取消 + 调 orchestrator；内联 worker `ensureWorkerStarted` / 独立进程 `scripts/worker.ts`）、`stream.ts`（`run_events` 持久化事件 → SSE 帧 `id:`/`data:`、心跳、job 终态收流）、`event-bus.ts`（进程内唤醒，跨实例轮询 DB 兜底）、`index.ts`（`enqueueAndStream` / `appendRunEvent` / `requestCancelRun`）。路由完成校验/幂等/准入/CAS 后一律入队任务并订阅事件流；SSE 断流只停止订阅，取消走 `POST /api/projects/:id/cancel`。改 SSE 协议需同步 ADR-002 / ADR-003 / 客户端
- `src/lib/apm.ts`：可选外部 APM（OTLP/HTTP JSON，`APM_OTLP_ENDPOINT` 未配置即 no-op）——`job.execute` / `llm.chat` / `tool.*` spans，`traceId = runId`，只放摘要不放 prompt 全文与密钥
- `src/lib/cache.ts`：进程内 TTL + LRU 缓存（`TtlCache`，`getOrSet` 合并并发 miss）——当前只缓存不可变版本 HTML（`/api/versions/:id/raw` + ETag/304）；权威状态不缓存
- `src/lib/llm/*`：Provider 抽象（`streamChat` 异步生成器）。Mock 必须输出与真实模型**同构的原始文本**，让解析/校验逻辑在无 Key 时也被完整覆盖
- `src/lib/debug/*`：调试工具台（`/debug`）的上下文装配 / 试跑解析 / 请求校验 / trace 链路构建（`trace.ts`：按 `traceId = runId` 聚合 runs span、关联产物、按记录引用重建上下文，纯函数有单测）。HTTP / SSE 错误信封的 `traceId` 在 run 启动后等于 `runId`（仅未启动 run 的前置门禁错误保留请求 UUID），消费端可跳 `/debug?trace=<runId>`。上下文装配必须与 `src/lib/agents/orchestrator.ts` 各阶段一致——system prompt 与 user message 构造函数的单一事实源仍在 `src/lib/llm/prompts.ts`，改编排上下文时同步改这里并跑 `debug.test.ts`
- `src/lib/perf/*`：Web 性能调试（参考 ai3d-lab-demo）——`metrics.ts` / `report.ts` 纯函数统计与事故包（有单测 `perf.test.ts`）；`bus.ts` 事件总线（默认关闭、环 600 条、可导出/导入）；`monitor.ts` 浏览器采集器（rAF 帧率 / 心跳 / PerformanceObserver / fetch & console 包装 / 预览消息，卸载须完整还原）；`preview-probe.ts` 注入预览 iframe 的 ES5 探针（raw 路由仅 `perf=1` 时注入，干净源码与隐藏探测 iframe 不注入）。`src/components/perf/` 挂载于根布局；生产默认关闭，`NEXT_PUBLIC_NUCLEUS_PERF=1` 开启，`available.ts` 是唯一门控
- `src/lib/view/*`：Agent 体验层纯函数视图模型（不碰 DOM / 网络，Node 单测）——`workspace.ts`（workspaceReducer 处理事件 / 运行状态 / 乐观状态 + deriveProbeHud / deriveHealPhase）、`stageRail.ts`（StageRail 与首页 LaunchSequence 步骤推导）、`buildSketch.ts`（流式 HTML → 里程碑与遥测，只增不减）、`planCard.ts`（草稿 / dirty / 状态 / 功能行增删）、`diff.ts`（行级 LCS diff）、`compare.ts`（版本对比基线）、`suggestions.ts`（上下文建议条）、`copy.ts`（错误码 → 人话）、`agents.ts`（角色人格元数据）。`src/components/studio/*`（StageRail / PlanCard / BuildSketch / ProbeHud / HealCard / PreviewFrame / VersionCompareModal / Composer / VersionFilmstrip / LaunchSequence / ToastViewport + hooks）、`src/components/agent/*`、`src/components/motion/*`（Starfield / sparkBurst / useReducedMotion / useLowEndDevice）、`src/lib/client/viewTransition.ts`（View Transitions API 渐进增强）。约定：动效 CSS-first 不引动画库；所有循环 / 粒子 / 揭晓必须支持 `prefers-reduced-motion` 与低端设备降级；版本 diff 拉取必须用 `/api/versions/:id/raw?bridge=0`（不注入 bridge / perf 探针）；取消链路须覆盖 SSE 流与双视口客户端探测等待并提示配额返还；体验改版不得破坏 `scripts/e2e.mjs` 的文本 / 选择器契约（见设计文档附录 B）
- `src/lib/traces.ts`：运行链路摘要纯函数（`summarizeProjectTraces` / `traceActionLabel`）——把 `runs` 按 `runId` 聚合为 `{ runId, startedAt, endedAt, calls, kinds }`，供项目详情页顶部「运行链路」弹窗与项目列表卡片 traceId 入口使用；Store `getLatestRunId(projectId)` 提供列表的最近 traceId（进行中回退 `activeRunId`）
- `src/lib/layout-check.ts`：**布局几何判定**纯函数（`sampleLayoutGeometry` 采样 + `analyzeLayout` 判定，无 DOM 依赖，工作台与 eval 共用同一口径）——`LAYOUT_OVERFLOW`（文档横向溢出）、`LAYOUT_MISALIGNED`（叠层元素与背景网格逐格边缘差 >6px，典型成因是位移用 `translate(col*100%)` 漏算 gap）、`CONTROL_OFFSCREEN`（可见控件跑到版面外）为 blocker；`LAYOUT_IRREGULAR_SPACING`（同行等宽元素间距不均）只给 warning。bridge 侧只负责量矩形（ES5 采样，两次 700ms / 1800ms 取末次，避开入场动画中间态），判定口径全在这里，便于单测与双端一致
- `src/lib/sandbox/*`：**服务端沙箱运行验收**（ADR-006）——`types.ts` 契约、`report.ts` 纯函数判定（`EGRESS_ATTEMPT` / `LAYOUT_OVERFLOW` / `NO_INTERACTION_EFFECT` / `SANDBOX_PAGE_ERROR` / `SANDBOX_LOAD_FAILED` / `SANDBOX_BLANK_PAGE` / `SANDBOX_HANG` 为 blocker，`SANDBOX_CONSOLE_ERROR` / 单次点击无反应 / 间距不均为 warning）、`drivers/playwright.ts`（浏览器级真执行：全新 context + `page.route` 拦截外部请求 + 总超时 + 截图只存 SHA-1 摘要；playwright-core 与浏览器路径走 `CHROME_PATH`）、`drivers/mock.ts`（无浏览器时的静态推断，**恒不权威**）、`index.ts`（`SANDBOX_DRIVER` / `SANDBOX_VERIFY` / `SANDBOX_STRICT` 选择与降级）。结论写 `versions.verify_json` + `runs(kind='verify')` + SSE `verify{stage:'server'}`
- `src/lib/html.ts` / `bridge.ts`：产物抽取、文档补齐、bridge 注入（纯函数，必须有单测）
- `src/lib/zip.ts` / `project-package.ts`：**下载工程包**用——零依赖 store 模式 zip（CRC32 + 中央目录 + EOCD，UTF-8 文件名）与导出骨架组装（`package.json` / `vite.config.ts` / `tsconfig.json` / `README.md` / `preview.html`，入口补 `type="module"`）。纯函数有单测；骨架只在导出时拼进 zip，**不写回 `versions.files_json`**，`/api/versions/:id/files` 仍只回模型产出的源码
- `src/components/*`：客户端组件；页面级 server component 只负责读库（`await getStore().xxx`）与注入初始数据

## 硬约定
1. **密钥只在服务端**：`LLM_API_KEY` / `DATABASE_URL` 等只在服务端读取，绝不进 `NEXT_PUBLIC_*`，绝不提交 `.env.local`。禁止借用其他项目的凭据（包括参考工程里的任何 Key）。环境里已有的 `ANTHROPIC_AUTH_TOKEN` 等会话凭据禁止用于本项目。
2. **预览隔离**：iframe 必须使用第二 origin（`src/lib/client/preview.ts` 的 `getPreviewOrigin()`）+ `sandbox`；不要改回同源 `srcdoc`。线上必须配 `NEXT_PUBLIC_PREVIEW_ORIGIN`（构建期内联，改后要重新构建/部署）。
3. **自愈熔断**：每个版本最多自动修复 1 次（`hasHealChild` 权威校验在服务端）；heal 版本不再触发自愈；忽略 `ResizeObserver loop` 类噪音。触发范围 = 运行时错误（`RUNTIME_ERROR`）**加**高置信度布局缺陷 blocker（`LAYOUT_OVERFLOW` / `LAYOUT_MISALIGNED` / `CONTROL_OFFSCREEN`，判定在 `src/lib/layout-check.ts` 纯函数）；`LAYOUT_IRREGULAR_SPACING` 等 warning 只进 runs 与修复卡，不触发自愈、不拦截交付。
4. **状态一致性（v1.0 状态机）**：`projects.status` 为 7 状态机 `planning → awaiting_approval → building → verifying → healing → ready | error`（`racing` 预留 v1.1，见 `src/lib/types.ts`）；任何非终态出口（成功 / 失败 / 校验失败 / 取消 / 超时 / 自愈熔断跳过）都必须收敛到 `ready` 或 `error`。所有迁移只经 CAS（`casUpdateProject`：同时匹配 `status` 与 `active_run_id`，rowcount=1 才生效；非法迁移 409）；非终态超时与审批过期由 `src/lib/reaper.ts` 回收（`error(INTERRUPTED)` / 计划过期）。`error` 不是死路：`POST /api/projects/:id/retry`（`decideRetry`：有已批准计划→`error→building` 重放构建，否则→`error→planning` 重走审批门；客户端不自动重发）。约定见 `docs/04-立项文档.md` §2 关键设计。
5. **存储双驱动平权**：Postgres 与 SQLite 行为必须一致（时间戳统一为 `number` ms；版本号原子自增；`UNIQUE(project_id, number)`）。改 schema 时两边 + `scripts/migrate.ts`（`MIGRATION_VERSION`）+ 契约测试一起改。
6. **SSE 事件协议（封套 `{ v: 1, ts, type, … }`，由 `sseEvent()` 补齐）**：`SSEEvent` 定义在 `src/lib/types.ts`，发起方在 `src/lib/agents/orchestrator.ts`（经 worker 落 `run_events` 后由事件流下发），消费方在 `src/lib/view/workspace.ts`（reducer）/ `WorkspaceClient.tsx` / `HomeClient.tsx`——改动需同步。`done` 永远最后一帧、`error` 可出现在 `done` 之前；消费端必须忽略未知事件 / 字段 / 枚举值（只加不改，见 ADR-002）；`probe_request → POST /api/projects/:id/probe` 握手属于协议的一部分。事件帧使用 SSE 标准 `id: <eventId>` + `data: <json>`，`GET /api/projects/:id/events` 支持 `Last-Event-ID` / `after` 断线续传（ADR-003）；断流≠取消，取消只经 `/cancel`。
7. **验证门槛**：提交前 `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build` 必须通过；改动涉及 UI/沙箱/自愈时再跑 `pnpm smoke` 与 `pnpm e2e`；改动服务端接口 / 队列 / 缓存 / 报表时再跑 `pnpm perf:api`（mock 实例）；改动 UI / 动效 / 预览 / 首屏时再跑 `pnpm perf:web`，并对照 `docs/09-上线收尾与性能专项.md`；改存储层或 schema 时先 `pnpm db:migrate`（SQLite 与 `DATABASE_URL` 各一遍），再用 `pnpm pg:test-server` + `DATABASE_URL` 跑一遍 `pnpm smoke`。换行符统一 LF（`.gitattributes` + `.editorconfig`）。
8. **相对导入**：`src/lib` 内部互相引用带 `.ts` 扩展名（Node 直接运行测试需要）；组件/路由使用 `@/lib/...` 别名。
9. **基础设施边界（ADR-003）**：长动作（planning / build / replan / edit / probe / heal）只经 `jobs` 队列 + worker 执行（Web 内联或 `pnpm worker` 独立进程；`claimJob` 原子领取 + 租约/心跳 + 取消标记）；`run_events` 是 SSE 的持久化事实源，事件保留 7 天由 reaper 惰性清理；限流计数落 `rate_limits`（固定窗口，多实例一致；Redis 替换边界为 `Store.hitRateLimit`）；缓存只允许不可变/可重建读视图，权威状态绝不缓存；只读副本仅用于报表 / Gallery 弱一致读。
10. **商业化计费边界（ADR-004）**：余额为 0 / 不足以冻结 hold 时，任何会调用 Agent 的入口（`POST /projects`、`/plan`、`/messages`、`/heal`、`/probe` 兜底）一律返回 `402 INSUFFICIENT_CREDITS`，不得先迁移状态；积分只能通过 `Store.applyCreditEntry` 原子写 `wallets + credit_ledger`（`(owner,type,ref_id)` 唯一即幂等）；hold 在准入时冻结、worker 在 `done(ready/awaiting_approval)` 结算（按 `runs` 实际 tokens，上限 hold）、失败 / 取消 / 中断 / 熔断 / reaper 回收全额退回；种子项目（`owner='seed'`）跳过计费；充值码 = `ADMIN_TOKEN`（**严禁落库、日志或回显**；timingSafeEqual + 充值尝试限流）；Phase 1 为 Mock 支付，不得对外宣称真实收款。
11. **埋点边界（ADR-005 · 精简版）**：只统计会消费 token 的 5 类动作（`planning / build / replan / edit / heal`）的 PV / UV，禁止扩展成页面浏览 / 点击漏斗 / 前端 SDK / 公开上报接口；只能在动作被服务端接受后经 `recordTokenAction` best-effort 记录（未通过准入 / 幂等重放 / 种子项目不计入；自动自愈在 `runProbeResult` 记录）；`analytics_events` 仅存 `id / name / owner / day / created_at`，不存 IP / UA / props / prompt；UV 复用匿名 owner cookie；自然日按 `ANALYTICS_TZ_OFFSET_MINUTES`（默认 UTC+8）；默认保留 180 天由 reaper 清理；埋点失败不得影响主流程。
12. **服务端沙箱验收边界（ADR-006）**：交付的运行时结论必须由后端独立执行产生（`src/lib/sandbox/`），浏览器 iframe 自检只作补充信号。硬要求：① 只有 `engine='playwright'` 且无降级的结论可标记 `authoritative=true`，`mock` / `off` 必须打标（UI 显示「未后端验收」），**严禁把静态推断冒充为已验收**；② 判定只用确定性信号（出站请求 / 未捕获异常 / 加载失败 / 横向溢出 / 点击无反应 / 空白页 / 长任务），`report.ts` 为纯函数且有单测；③ 结论落 `versions.verify_json` + `runs(kind='verify')` + SSE `verify{stage:'server'}`，视图层用 `flow.verifyServer`，不得复用 `verifyProbe`；④ 权威失败收敛为 `error(VALIDATION_FAILED)`（可用 `/retry` 重试），当前不自动叠加自愈；⑤ `SANDBOX_STRICT=1` 时 `/publish` 要求权威通过（409 `VERIFY_REQUIRED`），默认关闭；⑥ 引擎故障必须降级可见（`degraded` 原因写进证据），不得静默卡死交付。
