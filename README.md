# Nucleus v1.0 · 可信主链路（Golden Path）

> Atoms 风格 AI 应用生成原型：一句话想法 → Mike 分诊 → Emma/Bob 计划 → **人工确认计划** → Alex 构建 → 确定性校验 + 运行时探测 → 失败自愈 → 预览 / 迭代 / 回滚 → 发布 → 可观测闭环。
>
> 版本目标与契约见 [docs/nucleus-v1.0-立项文档.md](docs/nucleus-v1.0-立项文档.md)、[docs/agent-architecture.md](docs/agent-architecture.md)、[docs/adr/](docs/adr/)。

**在线 Demo**：<https://nucleus-atoms-demo.onrender.com>（Render 免费版 · Singapore · Neon Postgres；当前 `llm=mock`，15 分钟无访问会休眠，首次访问需等 30–60s 唤醒）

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
- **调试工具台（`/debug`）**：面向产研的上下文调试——按角色（Mike / Emma / Bob / Alex / Editor / Healer）预览将发给模型的 system / user 上下文（字符数、预估 tokens、上下文来源、请求体 JSON）；可临时覆盖 system / user 与 `max_tokens` 后真实试跑一次，查看原始输出、解析结果与 9 项契约校验，便于迭代提示词与上下文装配；不写 runs、不计配额，`ADMIN_TOKEN` 保护。
- **前端性能调试控制台**（参考 ai3d-lab-demo 的 LabDebugConsole / debugBus）：全局右下角「性能」浮窗——快捷键 `Ctrl/⌘+Shift+D` 开关，`?perf=1`（或 `?perf=events`）直达；支持浮窗 / 停靠右侧 / 收起 / 拖拽 / 缩放，布局持久化。**性能** Tab：rAF 实时帧率与帧间隔分位、60fps 预算、主线程心跳（250ms 定时器延迟）、长任务、Core Web Vitals（LCP / CLS / INP≈ / FCP / TTFB）、资源慢表、JS heap / DOM 节点、原始采样复制，以及**可见预览 iframe（生成的应用本身）**经 postMessage 上报的帧率 / 长任务 / 运行错误 / load / DOM 等指标。**事件** Tab：黑匣子事件总线（nav / frame / longtask / slow-interaction / fetch / SSE stream / runtime & console error / preview），一键复制事故包 / 摘要 / 原始 JSON、下载与导入回放。**帮助** Tab：30 秒上手 + 按现象找 Tab + 口径说明。开发环境默认开启；生产构建默认关闭，`NEXT_PUBLIC_NUCLEUS_PERF=1` 时开启（仅此时为可见预览 iframe 追加 `perf=1` 注入性能探针，查看源码 / 下载 / 隐藏探测 iframe 不受影响）。

## 快速开始

要求：Node ≥ 24、pnpm 9。

```bash
pnpm install
pnpm db:migrate                 # 显式迁移（SQLite ./data/app.db 或 DATABASE_URL 指向的 Postgres）
pnpm dev                        # http://localhost:3000
```

- 不填 `LLM_API_KEY` → 自动 Mock 模式；在 `.env.local` 填入 `LLM_PROVIDER=openai / LLM_BASE_URL / LLM_API_KEY / LLM_MODEL` 后重启即切真实模型（DeepSeek / 百炼 Qwen / 任意 OpenAI 兼容端点；`LLM_MODEL_FAST` 可选，用于 triage/plan）。
- `/admin`（线上运维台）与 `/debug`（调试工具台）需 `ADMIN_TOKEN`（`.env.local`），两页共用同一会话内的 token；每日生成配额 `DAILY_GENERATION_QUOTA`（默认 20）。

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
| `GET /api/versions/:id/raw?bridge=1\|0&perf=1\|0` | 版本 HTML（预览 / 源码 / 下载）；`perf=1` 额外汇入前端性能探针（仅性能调试台可用时由可见预览 iframe 携带） |
| `GET /api/admin/runs` | 线上运维台数据（`x-admin-token`） |
| `GET /api/debug/meta` | 调试工具台元数据：角色目录 + 当前模型 / max_tokens、评测集、示例输入（`x-admin-token`） |
| `POST /api/debug/context` `{agent, prompt, plan?, currentHtml?, instruction?, errorMessage?}` | 按角色装配上下文（system / user），不调用模型（`x-admin-token`） |
| `POST /api/debug/run` 同上 + `systemOverride? / userOverride? / maxOutputTokens?` | 真实试跑一次：返回原始输出、解析结果 / 契约校验、tokens、TTFT、耗时；不写 runs、不计配额（`x-admin-token`） |
| `GET /api/health/live` · `/api/health/ready` · `/api/health` | 存活 / 就绪 / 兼容别名 |

SSE 事件为封套 `{v:1, ts, type, …}`：`project` `stage` `triage` `plan_draft` `plan_approved` `delta` `verify` `probe_request` `heal` `version` `error` `done`（契约见 ADR-002）。

## 验证

| 检查 | 结果 |
|---|---|
| `pnpm typecheck` / `pnpm build` | ✅ |
| 单元测试 `pnpm test` | ✅ 49 项：契约解析兜底、静态校验规则、SQLite + Postgres（PGlite）仓储契约（plans / runs / quotas / idempotency / CAS / reaper）、orchestrator（审批门 / 校验重试 / 自愈 / 熔断 / 失败返还）、调试工具台（上下文装配与 prompt 单一事实源一致 / 计划校验 / 试跑解析）、前端性能调试台（帧率/长任务/资源/Vitals 统计、事件总线环与导入导出、事故包摘要、预览探针注入） |
| HTTP 冒烟 `pnpm smoke` | ✅ 17 项（mock，SQLite；Postgres 后端同样 17 项通过） |
| 浏览器 E2E `pnpm e2e` | ✅ 11 项：计划编辑批准 → 构建 → 客户端探测 → ready → 沙箱/交互 → 刷新持久化 → 注入 bug → 探测 → 自愈 → 回滚 → 发布 pinned → 源码 → `/admin` → 移动端 |
| 真实模型 `pnpm check:live --edit` | ✅ `qwen3.8-flash`：规划 3.2s（分诊 + 计划）；构建 45.0s / 6,417 tokens / 436 行 HTML；迭代 44.0s |
| 评测 `pnpm eval`（live，10 prompts） | ✅ 可运行率 **10/10**；自愈触发 1 次且成功；TTFT P50 611ms；构建 P50 55.2s；吞吐 94,301 tokens（[基线报告](docs/eval/report-2026-12-21-live-baseline.md)）。调优（自检清单 + Healer 全局修复规则）后复测 dashboard/todo/ledger 3/3 一次通过，dashboard 不再触发自愈（[对比](docs/eval/report-2026-12-21-live-baseline.md#调优对比nuc-1242026-12-21)） |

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

`.github/workflows/ci.yml`：push / PR → `pnpm install` → `pnpm db:migrate` → `typecheck` → `test` → `build` → 启动 mock 服务 → `smoke` + `e2e`（Ubuntu + Chrome）。最近 4 次 `main` push（Render Blueprint、线上运维台/调试工具台、README 截图）均 **success**（`gh run list -R ryanzhao-zy/atoms-demo` 可查）。

## 目录

```
src/lib/contracts/   策略常量 + 分诊 / 计划 / 蓝图解析与兜底校验
src/lib/agents/      orchestrator（状态机 / 审批 / 探测 / 自愈）、registry、runs（callLLM / 工具 trace）
src/lib/verify.ts    产物契约校验（静态 9 项）
src/lib/reaper.ts    非终态超时 / 待审批过期回收（返还配额）
src/lib/idempotency.ts  Idempotency-Key 准入与重放
src/lib/llm/         models（模型注册表 + 角色路由）、openai、mock、prompts
src/lib/debug/       调试工具台：上下文装配（与 orchestrator 同源）、试跑解析、请求校验、ADMIN_TOKEN 门禁
src/lib/perf/        前端性能调试台：纯函数统计（metrics/report）、事件总线（bus）、浏览器采集器（monitor）、预览 iframe 探针（preview-probe）
src/lib/store/       Store 接口 + sqlite / pg 双驱动 + 契约测试
src/app/api/         projects / plan / probe / messages / heal / rollback / publish / admin/runs / debug/* / health
src/app/admin        /admin 线上运维台（runs 汇总 + 明细）
src/app/debug        /debug 调试工具台（上下文预览 + 试跑 + 校验）
src/components/      HomeClient、WorkspaceClient（计划审批卡 + 客户端探测）、AdminClient、DebugClient、PublishedView
src/components/perf/ PerfConsole（浮窗 shell）+ PerformanceTab / EventsTab / HelpTab（挂载在根布局，开发 / NEXT_PUBLIC_NUCLEUS_PERF=1 时可用）
scripts/             migrate.ts、smoke.mjs、e2e.mjs、eval.mjs、live-check.mjs、seed.mjs、fake-openai-server.mjs、pg-test-server.mjs
```

## 已知限制（v1.x / v1.2+ 演进）

- 同步 SSE + 审批门两段请求；断线不续传、无任务队列 / worker 池（v1.2 `jobs`）。
- IP 限流为进程内内存（单实例）；多实例需迁 Redis / DB（v1.4）。
- 无 Credits 账本（v1.0 只做每日生成配额 + runs.cost_est）；无缓存 / 读副本；无外部 APM。
- 匿名 cookie 鉴权（按题设无需注册）；OIDC / 多租户 / 审计在 v1.x+。
- Race Mode、Visual Editor、Cloud Lite、Discover / Remix 等平台能力见立项文档 §9 后续路线。
