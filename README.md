# Nucleus v1.0 · 可信主链路（Golden Path）

> Atoms 风格 AI 应用生成原型：一句话想法 → Mike 分诊 → Emma/Bob 计划 → **人工确认计划** → Alex 构建 → 确定性校验 + **后端沙箱执行** + 运行时 / 布局几何探测 → 失败自愈 → 预览 / 迭代 / 回滚 → 发布 → 可观测闭环；构建失败停在 `error` 后可 **一键重试**（复用已批准计划 / 重新规划）。
>
> 线上地址：<https://nucleus-atoms-demo.onrender.com>（Render 免费版 · Singapore · Neon Postgres；当前 `llm=mock`；免费实例 15 分钟无访问会休眠，已配 GitHub Actions keep-alive 每 10 分钟探活 `/api/health/live`，偶发冷启动仍需 30–60s 唤醒）

## 文档入口

文档按 [docs/README.md](docs/README.md) 的顺序排列。时间有限时先看 [01 简要说明](docs/01-简要说明.md) 和 [02 设计思路](docs/02-设计思路.md)，再看 [04 立项文档](docs/04-立项文档.md) 的「关键取舍」；系统结构与按需查阅见 [05 Agent 架构](docs/05-agent-architecture.md)、[ADR](docs/adr/)、[06 黄金集与验证](docs/06-golden-test-cases.md) 等，索引里有完整说明。

## 截图

> 来自真实 `qwen3.8-flash`（live）运行：工作台为「极简分类待办」（初始生成 → 迭代改绿色主题 → 运行时错误自愈，共 3 个版本）；调试工具台试跑 50.4s / 739+6,472 tokens / 契约校验通过。

| 首页：一句话需求 + 灵感 Gallery | 工作台：方案 / 对话 / 版本时间线 / 实时预览 |
|---|---|
| ![首页](docs/screenshots/01-home.png) | ![工作台](docs/screenshots/02-workspace.png) |
| **线上运维台 `/admin`**：runs 成功率、P50 / P95 / P99、TTFT、成本、失败 Top | **调试工具台 `/debug`**：按角色预览上下文 / Trace 调试 |
| ![线上运维台](docs/screenshots/03-ops.png) | ![调试工具台 · 上下文预览](docs/screenshots/04-debug-context.png) |
| **调试工具台**：真实试跑 → 原始输出 + 解析 / 契约校验 + usage / TTFT | **发布页 `/p/[slug]`**：`latest` / `pinned` 公开访问 |
| ![调试工具台 · 试跑结果](docs/screenshots/05-debug-run.png) | ![发布页](docs/screenshots/06-published.png) |

## 功能概览

- **多 Agent 与计划审批门**：Mike 分诊组队 → Emma 计划（复杂需求追加 Bob 蓝图）→ 用户可编辑 / 重新规划 / 批准 → Alex 构建；`healer` 修复、`editor` 迭代。模型决定内容与修复，harness 决定流程、通过判定与次数上限。
- **确定性执行与自愈**：7 状态机 + CAS fencing；9 项产物契约校验 + 截断检测；第二 origin 隐藏 iframe 运行时探测 2.5s；静态修复与自愈各 ≤1 次/版本并带熔断。
- **版本、回滚与发布**：版本时间线、行级 diff / 版本对比、回滚；`latest` / `pinned` 发布与 `/p/[slug]` 公开访问；我的项目列表支持重命名与删除。
- **可靠性与计费**：统一错误信封（run 启动后 `traceId = runId`）、`Idempotency-Key` 重放、owner 授权、DB 限流、每日配额、持久化队列 + worker + SSE 断线续传 + 显式取消、reaper、显式迁移；积分钱包 / 账本（`hold → settle / refund`）、余额不足 `402 INSUFFICIENT_CREDITS`、Mock 充值。
- **可观测、调试与埋点**：`runs` 记录每次 LLM / 工具调用 → `/admin` 线上运维台 + **消费 token 动作 PV / UV 统计**（规划 / 构建 / 重规划 / 迭代 / 修复）；`/debug` 提供模板调试与 Trace 调试（按 `traceId = runId` 展开链路并带入试跑），详情页顶部「运行链路」弹窗与项目列表卡片直接展示并复制最近 traceId / 打开 Trace 调试；`pnpm eval` 10 条固定 prompts 真实浏览器评测；`PerfConsole` Web 性能调试浮窗（`?perf=1`）。
- **Agent 体验层**：LaunchSequence、StageRail、PlanCard 2.0、BuildSketch、ProbeHud、HealCard、预览揭晓、Composer、版本胶片、移动端双视图；CSS-first 动效，支持 `prefers-reduced-motion` 与低端设备降级。

## 快速开始

要求：Node ≥ 24、pnpm 9。

```bash
pnpm install
pnpm db:migrate                 # 显式迁移（SQLite ./data/app.db 或 DATABASE_URL 指向的 Postgres）
pnpm dev                        # http://localhost:3000
```

- **低内存机器跑 dev**：先跑 `pnpm clean:orphans`——Windows 下 `next dev` 崩溃 / 被强杀后，`.next/dev/build/postcss.js` worker 不会随父进程退出，实测一个上午能积到 859 个（≈5.8 GB），症状就是端口空着、页面一直转圈、示例打不开，连 shell 都 fork 不出来。`next dev` 默认只给 Turbopack 2 个 CPU（`NEXT_DEV_CPUS=4` 可放开）；日志里若见 `process out of memory` / `uv_spawn` 失败，先清孤儿进程、关掉多余的 `next` 实例与 Chrome 标签，删 `.next` 再重启；实在紧张就改用 `pnpm build && pnpm start`（单进程，内存峰值低得多）。
- 不填 `LLM_API_KEY` → 自动 Mock 模式；在 `.env.local` 配置 `LLM_PROVIDER=openai / LLM_BASE_URL / LLM_API_KEY / LLM_MODEL` 后重启切真实模型（`LLM_MODEL_FAST` 可选，用于 triage / plan）。
- `/admin` 与 `/debug` 需要 `ADMIN_TOKEN`（两页共用同一会话 token）；新 owner 初始积分为 0，需先访问 `/billing` 用充值码（= `ADMIN_TOKEN`）完成 Mock 充值。
- 长动作经持久化队列执行：默认 Web 进程内联 worker；分离部署可设 `INLINE_WORKER_DISABLED=1` 后另起 `pnpm worker`（多副本安全，见 [ADR-003](docs/adr/ADR-003-infrastructure-hardening.md)）。
- 埋点无需配置：服务端在 5 类消费 token 动作被接受时自动记录，`/admin` 的「Token 消耗动作（PV / UV）」直接可见；自然日默认 UTC+8（`ANALYTICS_TZ_OFFSET_MINUTES` 可调）。
- 完整环境变量与配置见 `.env.example`，代码目录职责见 [Agent 架构](docs/05-agent-architecture.md) 与 `CLAUDE.md`。

## 关键接口

| 接口 | 说明 |
|---|---|
| `POST /api/projects` `{prompt, mode}` | 规划（SSE；`fast` 继续构建到 `probe_request`）；可带 `Idempotency-Key`；积分/配额准入 |
| `POST /api/projects/:id/plan` `{action: approve\|edit\|replan, plan?}` | 审批门；`approve/edit` 继续构建（SSE） |
| `POST /api/projects/:id/probe` `{versionId, ok, issues[]}` | 运行时探测结果回报：ok → ready；错误 → Healer 自愈 → 新 `probe_request` |
| `POST /api/projects/:id/messages` `{content}` / `/heal` | 对话迭代 / 手动修复（每版本 ≤1 次熔断） |
| `POST /api/projects/:id/rollback` `{versionId}` / `/publish` `{mode, versionId?}` | 回滚当前版本 / 切换 `latest\|pinned` 发布 |
| `GET /api/projects/:id/events` / `POST .../cancel` | SSE 断线续传（`Last-Event-ID` / `after` / `run`）/ 显式取消当前 run |
| `POST /api/projects/:id/retry` `{action?: replan}` | `error` 项目显式重试：有已批准计划 → 重放构建；否则回到重新规划；`action=replan` 强制重规划（SSE，新 `runId` 冻结积分） |
| `PATCH /api/projects/:id` `{title}` / `DELETE /api/projects/:id` | 重命名（owner、1–60 字符、处理中 409）/ 删除项目及级联数据 |
| `GET /api/versions/:id/files` | 版本的多文件工程源码（单 HTML 返回 `{ files: null }`）；前端源码弹窗可导出 **zip 工程包**（补 `package.json` / vite 配置 / README / `preview.html`，解压后 `npm install && npm run dev`） |
| `GET /api/versions/:id/raw?bridge=1\|0&perf=1\|0` | 版本 HTML（预览 / 源码 / 下载）；缓存 + `ETag`/304 |
| `GET /api/billing/summary` / `POST /api/billing/recharge` | 余额与流水 / Mock 充值 |
| `GET /api/admin/runs` / `GET /api/admin/analytics?days=7` | 线上运维台 runs 数据 / 消费 token 动作 PV·UV 统计（`x-admin-token`） |
| `GET /api/debug/meta` · `/trace/[runId]` · `POST /context` · `/run` | 调试工具台：元数据 / trace 链路 / 上下文装配 / 真实试跑（`x-admin-token`） |
| `GET /api/health/live` · `/api/health/ready` · `/api/health` | 存活 / 就绪 / 兼容别名 |

SSE 事件封套 `{v:1, ts, type, …}`：`project` `stage` `triage` `plan_draft` `plan_approved` `delta` `verify` `probe_request` `heal` `version` `error` `done`；帧格式 `id: <eventId>\ndata: <json>\n\n`（契约见 ADR-002 / ADR-003）。

## 验证

| 检查 | 结果 |
|---|---|
| `pnpm typecheck` / `pnpm lint` / `pnpm format:check` / `pnpm build` | ✅（lint 0 errors，保留既有 `set-state-in-effect` warnings） |
| `pnpm golden`（36 项确定性黄金集） / `pnpm test`（186 项） | ✅ 全过（含仓储双驱动契约、基础设施 10、计费 6、埋点 3） |
| `pnpm smoke`（27 项，SQLite 与 Postgres/PGlite 两端） / `pnpm e2e`（25 项，本机 Chrome/Edge） | ✅ 全过 |
| `pnpm check:multifile`（多文件 React 产物验收 10 项，`MOCK_PROJECT_FILES=1` 独立实例） | ✅ 全过（四件套契约、esbuild 内联无外链、edit / heal 保持多文件、发布可用） |
| `pnpm perf:api`（核心接口压测，9 场景 / 784 请求，mock 实例） | ✅ 全过（健康 / raw 缓存 / 详情 / 事件回放 / admin / debug / probe 409） |
| `pnpm perf:web`（Web 端性能验收，8 项检查，本机 Chrome/Edge） | ✅ 全过（首页 / 工作台 TTFB·FCP·LCP·CLS、长任务、rAF、交互、390px、reduced-motion） |
| 后端沙箱运行验收（ADR-006） | ✅ 判定与降级语义单测 10 项（`src/lib/sandbox/sandbox.test.ts` 8 项 + orchestrator 落库 1 项 + reducer 归约 1 项）、`verify_json` 双驱动契约；默认 `SANDBOX_DRIVER=mock` 不阻断链路，`playwright` 档在有 Chrome/Edge 的环境做真执行 |
| `pnpm check:live --edit` / `pnpm eval`（live，10 条） | ✅ `qwen3.8-flash`：`v1.1.1` 多文件提示词已复跑 `check:live --edit`（规划 2.7s、构建 49.4s / 8,772 tokens / React 四件套、迭代 47.0s 保持多文件）；历史 eval 可运行率 10/10，调优后 dashboard/todo/ledger 3/3 一次通过（[基线](docs/eval/report-2026-12-21-live-baseline.md) · [复测](docs/eval/report-2026-12-21-live-tuned.md)），10 条评测待按新提示词复跑 |

测试分层、门禁与评测命令见 [06 黄金集与验证](docs/06-golden-test-cases.md)；`pnpm eval --only dashboard` 可抽测单条，报告落 `docs/eval/`。

## 部署与 CI

- **线上**：Render Web Service（Blueprint [`render.yaml`](render.yaml) · Singapore free）+ Neon Postgres；启动先 `scripts/migrate.ts` 再 `next start`；健康检查 `/api/health/ready`；`DATABASE_URL` / `ADMIN_TOKEN` / `LLM_API_KEY` 在控制台配置。当前 `llm=mock` 且 `NEXT_PUBLIC_PREVIEW_ORIGIN` 为空（预览退化为同源），补齐后重新部署即可恢复 live 与跨 origin 隔离。
- **Render 免费版休眠与保活**：免费 Web Service 15 分钟无入站请求会被休眠回收，下次访问冷启动约 30–60s（数据在 Neon 不受影响；进行中的 SSE 长连接算入站流量，异常中断由 jobs 租约 + reaper 兜底）。仓库内置 [`.github/workflows/keepalive.yml`](.github/workflows/keepalive.yml)，每 10 分钟请求 `/api/health/live` 保活：public 仓库定时 Actions 免费；可在仓库 Settings → Variables 配 `KEEPALIVE_URL` 覆盖地址，或手动 `workflow_dispatch` 演示前预热。只打 liveness 不查库，避免唤醒 Neon 消耗免费计算额度。GitHub `schedule` 为 best-effort 且 60 天无仓库活动会停用，需要严格在线可用 UptimeRobot / cron-job.org 5 分钟监控兜底，或升级 Render Starter / 用 `Dockerfile` 自托管。免费额度为 750 实例小时/月/workspace，单服务 24h 常驻约 730–744h，同一 workspace 不要再跑其他常驻免费服务。
- **自托管 / 备选**：`Dockerfile` + `docker-compose.yml`（app + Postgres）或单机 SQLite 卷；`NEXT_PUBLIC_PREVIEW_ORIGIN` 为构建期 build arg（需第二域名）。
- **CI**：`.github/workflows/ci.yml`：install → `db:migrate` → typecheck → lint → format:check → test → build → mock 服务 → smoke + perf:api + perf:web + e2e → 独立 3001 多文件实例 → `check:multifile`。

## 已知限制

- 匿名 cookie 归属，无 OIDC / 多租户 / 审计；交付为单页 HTML + `localStorage`（源码可为多文件 React 工程，由平台 esbuild 内联打包，仍无真实后端 / 沙箱与多页面部署）。
- 计费仅 Phase 1 Mock 充值（无真实支付 / 订阅 / 发票 / 订单表）；每日次数配额与积分余额并存。
- 埋点精简为服务端动作统计：只记录 5 类消费 token 动作的 PV / UV（无页面浏览 / 漏斗 / 第三方分析）；UV 为匿名 owner cookie 口径；种子项目不计入，动作被接受即计数（取消 / 失败不扣回）。
- 执行侧为 at-least-once 租约重领；缺步骤账本 / exactly-once / worker 池 / Redis 限流；缓存为进程内，只读副本仅报表与 Gallery 弱一致读。
- 后端沙箱验收是**浏览器级**隔离（headless Chrome/Edge + 请求拦截 + 超时），不是容器 / 内核级；默认档 `mock` 只做静态推断并标「未后端验收」，线上免费实例无浏览器环境，要拿权威结论需自托管 verify worker（见 [ADR-006](docs/adr/ADR-006-server-runtime-verification.md)）。
- 线上 `NEXT_PUBLIC_PREVIEW_ORIGIN` 未配、`LLM_API_KEY` 未填；CI 已接入核心接口压测与 Web 端性能验收基线（`pnpm perf:api` / `pnpm perf:web`），更大负载压测与完整端侧验收待上线收尾阶段执行（方案见 [上线收尾与性能专项](docs/09-上线收尾与性能专项.md)）；产品体验专项（任务走查 / 异常边界态 / 小样本可用性测试）待上线前执行（方案见 [产品体验专项](docs/11-产品体验专项.md)）；Race Mode、Visual Editor、Cloud Lite、Discover / Remix 留待后续。

## 免责声明

> 可直接对外转发的完整版见 **[docs/13-能力边界与免责声明.md](docs/13-能力边界与免责声明.md)**（含技术栈边界、审核覆盖范围与已知未验证项）。以下为仓库内摘要。

> 最后更新：2026-12-22。本文档及本项目仅用于个人学习与面试演示评估，不构成任何商业服务承诺。

- **项目性质**：Nucleus 是一个「Atoms 风格」的 AI 应用生成原型，用于展示 Agent 编排、可靠性工程与可观测性的设计取舍。与 Atoms 官方无任何关联、合作或授权背书；文中提及的 Atoms 及其他产品名称、商标归其权利人所有。产品与竞品调研基于公开资料整理，可能随时间变化或存在偏差。
- **非商业服务 / 无 SLA**：线上演示环境（Render 免费实例 + Neon Postgres）为个人演示用途，不对外提供正式服务，不承诺可用性、持久性、备份或响应时效；实例可能休眠、冷启动（30–60s）、被平台回收，演示数据可能随时被重置或清理。演示中出现的限流、超时、中断或 5xx 属正常现象。
- **计费为 Mock**：商业化仅实现 Phase 1 演示：积分为虚拟演示积分，充值码为演示 token，**不涉及任何真实收款、支付、结算、订阅或发票**，不构成购买或消费关系；上线演示环境的模型调用费用由项目所有者自行承担，每日配额与积分仅用于演示与限流。
- **运行验收**：交付的运行时结论优先由**后端沙箱**（headless 浏览器真执行 + 外部请求拦截 + 超时保护）产生并留证；浏览器 iframe 自检为补充信号。默认 `SANDBOX_DRIVER=mock`（静态推断、不权威），真执行需 `playwright` 档 + 本机/自托管 Chrome·Edge；隔离强度为浏览器级，容器级（断网、cgroup 限额）排在 v1.2。详见 [ADR-006](docs/adr/ADR-006-server-runtime-verification.md)。
- **AI 生成内容**：生成结果由大模型产出，可能存在事实错误、不完整、不安全或不可运行的代码；生成物为单页 HTML 原型（多文件工程也在服务端内联打包为单页），运行于 iframe 沙箱，仅供演示与评估，**不得直接用于生产环境、重要决策或商业用途**，使用前请自行审查。
- **数据与隐私**：项目使用匿名 cookie 标识 owner，无真实登录、多租户隔离或审计能力；埋点仅在服务端统计 5 类消费 token 动作的 PV / UV（不存 IP / UA / prompt）。请勿在演示环境中输入个人敏感信息、账号密码、密钥、公司机密或任何不宜公开的内容；发布页 `/p/[slug]` 为公开访问链接，发布前请自行确认内容。
- **运行与安全边界**：演示环境可能采用简化配置（如第二预览域名为空时退回同源 iframe + sandbox、Mock 与真实模型模式切换等），不等同生产级隔离与安全加固；密钥仅存于服务端环境变量，不写入前端或数据库。
- **第三方依赖**：项目依赖的开源软件遵循各自许可证；若启用真实 LLM，调用行为及费用受对应模型服务方条款约束。
- **责任限制**：本项目按「现状」提供，不作任何明示或默示担保；因使用或依赖本项目（含生成物、调研结论与演示数据）产生的任何直接或间接损失，作者不承担责任。
