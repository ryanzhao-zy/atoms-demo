# Nucleus v1.0 · 简要说明

> 给评审的 3 分钟版本。完整方案、契约与里程碑见 [nucleus-v1.0-立项文档.md](nucleus-v1.0-立项文档.md)、[agent-architecture.md](agent-architecture.md)、[ADR-001](adr/ADR-001-agent-design-pattern.md) / [ADR-002](adr/ADR-002-agent-progressive-delivery-contracts.md)。
> 数据截至 2026-12-21 21:55。

Nucleus 是 Atoms 风格的 AI 应用生成原型：一句话需求 → AI 团队分诊、出计划、经人确认后构建 → 确定性校验 + 运行时探测 → 失败自愈 → 预览、迭代、回滚、发布 → 全程写 runs 可观测。

v1.0 只做一条「可信主链路」：证明的不只是能生成，而是**每一步可解释、可恢复、可度量**。

**边界声明**：不是 Atoms 的功能平替，而是「可信交付链路」的垂直切片——主动放弃功能广度，换取确定性、可验证与可演示（取舍与升级触发见下方「关键取舍」及 [立项文档 §5 关键取舍](nucleus-v1.0-立项文档.md)）。

---

## 一、实现思路与关键取舍

**一句话思路**：模型负责决策，harness 负责确定性边界。

- **模型决定**：要哪些角色（Mike 分诊）、做成什么样（Emma 规格 / Bob 蓝图）、怎么写（Alex）、错了怎么修（Alex / Healer）。
- **harness 决定**：流程顺序、产物是否合格（9 项契约校验）、是否要探测（客户端隐藏 iframe 2.5s）、是否重试 / 自愈（每版本 ≤1 次）、何时熔断、状态怎么迁移（7 状态 CAS）。
- **观测反哺**：所有模型调用与工具步骤落 `runs`，`/admin` 与 `eval` 读同一份数据，形成「观测 → 评测 → 调优」闭环。

主链路：

```
创建 → Mike 分诊 → Emma 计划（复杂需求 + Bob 蓝图）→ 审批门（可编辑 / 批准 / 重规划）
     → Alex 流式构建 → 契约校验（9 项 + 截断）→ 客户端运行时探测
     → 有错：Healer 自愈（≤1 次）→ 复验 → ready → 迭代 / 回滚 → 发布（latest / pinned）
```

**关键取舍**

| 取舍 | 选择 | 代价与理由 |
|---|---|---|
| Agent 编排 | 受约束的多 Agent + 自研轻量 Orchestrator（状态机 + 角色注册表 + 工具闭集），不引编排框架 | 不引依赖、SSE 与 Store 直连；代价是没有 checkpoint / 断点续跑——出现多步动态工具循环或超 300s 任务时再评估 LangGraph.js / Inngest |
| 生成物 | 单文件 HTML（不做多文件工程、不生成后端） | 契约极简、可运行率高、可下载、可快照回滚、可塞进一个 iframe；代价是做不了复杂工程与后端，多文件 + 真实沙箱放 v2.0 |
| 人机协作 | 默认停在计划等用户确认（`review`），保留 `fast` 一步直达 | 关键节点由人把关，同时不牺牲效率；代价是拆成两段请求、多一次状态迁移 |
| 校验与修复 | 确定性校验 + 客户端真实 iframe 探测 + 模型修复（≤1 次，harness 封顶） | 只拦「不可运行」：截断 / 外链 / 缺脚本 / 运行时错误；Serverless 无 Chromium，所以探测放客户端；质量评分（Judge / 相似度）本期不做，避免不可复现 |
| 状态一致性 | 7 状态机 + CAS 唯一写者（`status + active_run_id`，rowcount=1 才生效）+ reaper 回收超时与过期计划 | 并发 / 超时 / 刷新都可解释、可恢复；代价是无队列，靠两段请求落在 300s 内，断线续传放 v1.2 |
| 服务端可靠性 | 统一错误信封、`Idempotency-Key` + 唯一约束 + 响应重放、owner 每日配额落库（准入 hold → 终态返还）、显式 migration（生产不自动建表）、对象级授权 | 只做「不改架构即可落地」的确定性机制；IP 限流仍是进程内计数，多实例下只作尽力而为，精确限流放 v1.4 |
| 存储 | 本地默认 SQLite（`node:sqlite`，零依赖 / 可离线），线上 `DATABASE_URL` 切 PostgreSQL（`pg` Pool，Neon）；同一 `Store` 接口 + 共享契约测试（SQLite 与 PGlite 真实 PG 引擎跑同一份断言） | 为什么不全用 Postgres：本地免装服务 / 免网络、评审开箱即跑，单机卷与 CI 轻量；为什么线上不用 SQLite：Serverless / 多实例文件不持久、无法共享；代价：每条查询与迁移双实现 + 契约对齐，不依赖单库独有特性；新表 / 新列两边 + migration + 契约测试同步改 |
| 可观测 | `runs` 是一等公民：每次 LLM / 工具调用记 agent、model、tokens、cost_est、duration、ttft、error_code；`/admin` 与 `eval` 同源 | 口径一致，能回答「慢在哪、贵在哪、错在哪」；代价是少量写入放大，可忽略 |
| 范围 | 可信主链路 + 商业化 Phase 1（积分钱包 / 账本 / Mock 充值）；Race / Visual Editor / Cloud / 完整 Credits 周期 / 社区不在默认路径 | 对照 Atoms：Atoms 用 Race Mode 在生成前并行择优提高一次成功率；本版用「确定性校验 + 探测 + 有界自愈」在生成后兜底——同一命题（可靠性 / 成本）的另一种解法。商业化 Phase 1（ADR-004）：余额 0 不允许使用 Agent、hold→settle/refund、充值码 = ADMIN_TOKEN（Mock）；真实支付/订阅/发票留 Phase 2；Race 留作 v1.1 |

**焦点取舍：为什么一期是单文件 HTML（与 Atoms 的边界）**

- **定位**：不是 Atoms 的功能平替，而是「可信交付链路」的垂直切片；Atoms 用广度覆盖 0→1（Race / Cloud / Visual Editor / 增长），本期只保留能证明「可解释、可恢复、可度量」的最小闭环。
- **约束**：同步 SSE 需落在 Serverless 300s 内；无服务端 Chromium / 容器沙箱；周期约 27h；核心要证明可信交付，而非生成广度。
- **选择单文件的收益**：产物即契约——HTML 可静态校验 9 项、可塞进隐藏 iframe 做 2.5s 运行时探测、整文件快照/回滚/发布语义清晰；Mock 与真实模型同构，离线也能跑全流程并可稳定复现。
- **明确代价**：无真实后端与共享数据（localStorage）；复杂多页面工程做不了；迭代为整页重写，token 随 HTML 增长；`/p/[slug]` 是应用内展示，不是独立生产环境。
- **与 Atoms 的取舍映射**：Race（生成前择优）→ 9 项校验 + 运行时探测 + ≤1 次自愈（生成后兜底）；Atoms Cloud → 本地持久化 + `/p/[slug]`，Cloud Lite 列 v1.2；Visual Editor → 对话整页重写 + 版本时间线 / 回滚；21+ 模型 → 注册表 + 可选 fast/coder 路由；Credits → 每日配额 + `runs.cost_est` 之上补齐 Phase 1 积分账本（钱包 / 流水 / hold→settle/refund / Mock 充值码 = ADMIN_TOKEN），真实 Stripe 收款与订阅周期留 Phase 2。
- **升级触发**：真实数据库 / 登录 / 支付 / 多人协作 / 复杂多文件工程成为主需求，或整页重写 token 成本成瓶颈 → v2.0 多文件 + 真实沙箱 + 后端生成；v1.0 的 `AppArtifact` / 工具白名单 / SSE 信封 / `Store` 契约不写死在单文件上。
- **数据层（库表设计）**：13 张表 = 业务 8 表（`projects / plans / messages / versions / runs / quotas / idempotency_keys / schema_migrations`）+ 基础设施 3 表（`jobs / run_events / rate_limits`）+ 商业化 2 表（`wallets / credit_ledger`）；本地默认 SQLite、线上 `DATABASE_URL` 切 Postgres，同一 `Store` 接口 + 共享契约测试保证两端行为一致；字段 / 索引 / 迁移纪律（`003_billing`）见 [立项文档 §5「数据模型与库表设计」](nucleus-v1.0-立项文档.md)。

---

## 二、当前完成程度

截至 2026-12-21 21:55（仓库当前状态）：

| 模块 | 状态 | 证据 |
|---|---|---|
| G1 主链路（创建 → 分诊 → 计划 → 审批 → 构建 → 校验 → 探测 → 自愈 → 预览 / 迭代 / 回滚 / 发布） | ✅ 已实现 | 16 个 API 路由（projects / plan / probe / messages / heal / rollback / publish / admin/runs / debug/meta·context·run / health/live·ready / versions raw）；`/`、`/project/[id]`、`/p/[slug]`、`/admin`（线上运维台）、`/debug`（调试工具台）五个页面 |
| G2 模型决策（分诊、结构化计划 + 蓝图、审批门 `review / fast`、`replan`、模型注册表 + 阶段路由） | ✅ 已实现 | `src/lib/agents/orchestrator.ts`、`src/lib/contracts/`、`src/lib/llm/models.ts`（默认单模型；配置 `LLM_MODEL_FAST` 后快慢分流） |
| G3 确定性执行（7 状态机 + CAS + reaper；9 项契约校验 + 截断；探测握手 + 自愈熔断；幂等 / 配额 / 授权 / 错误信封；health 探针；发布 `latest / pinned`） | ✅ 已实现 | `src/lib/verify.ts`、`reaper.ts`、`idempotency.ts`、`errors.ts`、`health.ts` |
| G4 可观测闭环（runs 埋点 → `/admin` 线上运维台 → eval harness → 基线报告 → 一轮调优） | ✅ 已实现 | `runs` 表；`/admin`；`scripts/eval.mjs` + `docs/eval/prompts.json`（10 条）+ [首轮基线报告](eval/report-2026-12-21-live-baseline.md) + [调优复测](eval/report-2026-12-21-live-tuned.md) |
| 调试工具台（`/debug`：6 角色上下文预览 → 覆盖 system / user / max_tokens → 真实试跑 → 原始输出 / 解析 / 9 项契约校验） | ✅ 已实现 | `src/lib/debug/*`（上下文装配与 `prompts.ts` 单一事实源对齐，+5 项单测）；`/api/debug/{meta,context,run}`（`ADMIN_TOKEN` 保护）；不写 runs、不计配额；与线上运维台互相链接；截图见 README |
| 工程保障（CI、显式 migration、双驱动契约测试、smoke / e2e / live-check） | ✅ 已配置 | `.github/workflows/ci.yml`（install → db:migrate → typecheck → test → build → smoke → e2e）；`scripts/migrate.ts` |
| 线上部署（Render + Neon）+ 种子 Gallery | ✅ 已上线 | <https://nucleus-atoms-demo.onrender.com>（Render Blueprint `render.yaml` · Singapore 免费版 · Neon Postgres；启动先 `scripts/migrate.ts` 再 `next start`；`/api/health/ready` 200 · `db=postgres`；3 个种子发布页 200；当前 `llm=mock` 待填自有 Key；15 分钟无访问休眠） |
| 交付收尾：第二域名预览 origin（当前 `NEXT_PUBLIC_PREVIEW_ORIGIN` 为空 → 预览退化为同源）、手机 / 无痕实测、2 分钟录屏、发布说明 | ⏳ 未完成（NUC-128 余项） | 线上预览隔离弱化（同源）；录屏与发布说明待补 |
| 数据反哺调优（≥1 轮 before / after，NUC-124） | ✅ 已完成 1 轮 | BUILDER 自检（els 缓存表覆盖所有 id + 判空）+ HEAL 同类问题全局修 → dashboard 149.2s / 22,165 tokens（含自愈）→ 88.8s / 11,462 tokens（无自愈），3/3 一次通过（[调优复测](eval/report-2026-12-21-live-tuned.md)）；`LLM_PRICE_*` 仍为 0（成本列显示 0） |

**验证结果**（本次重跑 + 仓库 README 记录）

| 检查 | 结果 |
|---|---|
| `pnpm typecheck` / `pnpm test` | ✅ 通过 / 129 项全过（含黄金集 36 项 + 基础设施单测 10 项 + 商业化计费 6 项） |
| `pnpm smoke`（mock） | ✅ 24 项（SQLite 与 Postgres 后端各 24 项；含计费准入 402 / 充值码校验 / 手动修复闭环 / SSE 事件回放） |
| `pnpm e2e` | ✅ 23 项：/billing 充值（余额 0 → 错误充值码 → 到账与流水）→ 计划编辑批准 → 构建 → 探测 → 沙箱 / 交互 → 刷新持久化 → 注入 bug → 自愈 → 回滚 → 发布 pinned → 源码 → `/admin` → 移动端 + 体验链路 / 取消链路 / diff / 移动端双视图 / reduced-motion |
| `pnpm check:live --edit`（qwen3.8-flash） | ✅ 规划 3.2s；构建 45.0s / 6,417 tokens / 436 行；迭代 44.0s |
| `pnpm eval` 首轮基线（live，10 条 prompts） | ✅ 可运行率 10/10；自愈触发 1/10、成功 1/1；端到端 P50 61.7s / P95 149.2s；构建 TTFT P50 611ms；平均 9,430 tokens |
| 调试工具台 `/debug`（mock 走查 + live 试跑） | ✅ 6 角色上下文装配（Alex：system 1,233 / user 157 字符 ≈ 464 tokens）+ 真实试跑 Alex：`qwen3.8-flash` 50.4s / TTFT 825ms / 739+6,472 tokens / 契约校验通过；不写 runs；390px 无溢出 |

**明确没做（v1.0 之外 / 已知限制）**

- 平台能力（P1）：Race Mode、Visual Editor、Cloud Lite、Credits 完整计费周期（真实 Stripe / 订阅 / 发票 / 退款 / 每日赠送；Phase 1 积分账本 + Mock 充值已落地）、Discover / Remix、版本 diff、长任务恢复（步骤账本 / `job_resumed` 续跑；`jobs` + worker + SSE 续传已提前落地）；
- 基础设施：任务队列 + worker + SSE 断线续传、DB 限流、OTLP APM、不可变版本缓存、可选只读副本已提前落地（[ADR-003](adr/ADR-003-infrastructure-hardening.md)）；仍待补：Redis 限流（替换边界 `Store.hitRateLimit`）、worker 池 / 步骤账本 / exactly-once、分布式缓存、多版本迁移回滚；
- 账号与商业化：OIDC / 多租户 / 协作、自定义域名、GitHub 同步导出、对象存储、Stripe 真实收款（Phase 2；Phase 1 为 ADMIN_TOKEN 充值码 Mock）、增长 Agent（SEO / Ads / 数据）、多模态（视频 / 图像 / PPT / 3D）、多文件工程 + 真实沙箱 + 后端生成；
- 已知边界：执行侧已切持久化任务队列 / worker + SSE 断线续传 + DB 限流 + OTLP APM + 不可变版本缓存 + 可选读副本（ADR-003）；仍是 at-least-once 租约重领、进程内缓存、读副本仅报表 / Gallery 弱一致读；匿名 cookie 归属（题设无需注册）。

---

## 三、如果继续投入时间：扩展方向与优先级

排序原则：**先补齐「能上线、能证明」的证据，再按「对可信交付的杠杆 / 成本」排序**；平台能力放在可信主链路稳定之后。

| 优先级 | 扩展 | 为什么是现在 | 依赖 / 触发条件 |
|---|---|---|---|
| P0 | **① 上线收尾**：Render + Neon 已上线（3 个种子在线）；补第二域名预览 origin 恢复预览隔离、在 Render 控制台填自有 LLM Key 切 live 并重跑 seed、手机 / 无痕实测、2 分钟录屏与发布说明 | 线上已可访问；补齐预览隔离与真实模型后才是完整 v1.0 交付 | 第二域名 → `NEXT_PUBLIC_PREVIEW_ORIGIN` → 重新部署；Render 控制台填 `LLM_API_KEY` |
| P0 · 已完成 | **② 第 1 轮数据调优**（NUC-124）：dashboard 149.2s / 22,165 tokens（含自愈）→ 88.8s / 11,462 tokens（无自愈），3/3 一次通过 | 已产出 before / after 硬证据（[调优复测](eval/report-2026-12-21-live-tuned.md)） | 后续：扩到 10 条全量 + 线上 runs 对账；补设 `LLM_PRICE_*` |
| P1 | **③ 长任务队列**：`jobs` 表 + worker + SSE 订阅续传 | 突破 Serverless 300s 上限与断线丢失；是 Race 与长任务的地基 | 先冻结 `jobs` 契约；可基于 ② 后的实例 |
| P1 | **④ Race-lite（N=2）**：并行两个候选 + 确定性评分（结构 / 运行时 / 启发式，可选 Judge）+ 对比采纳 | 对齐 Atoms Race Mode；已有 10 条评测集与运行时探测，评分可复用 | 依赖 ③（并发与取消）；先只做 N=2，不做 4 路 |
| P1 | **⑤ Visual Editor**：预览注入 inspector，点选元素 → selector → 定向修改 → 新版本 | 体验杠杆最大：比整页重写省 token、更精准，也回应 Atoms 的 Visual Editor | 依赖预览沙箱与版本快照（均已有） |
| P1 | **⑥ Cloud Lite**：`app_data` + Data API + app token + `window.nucleusData` SDK + 数据面板 | 让生成物从「本地 localStorage」升级为「可共享数据」，是 Atoms Cloud 的最小切片 | 需先确定数据归属与 token 模型；可独立于 ③ |
| P2 · Phase 1 已完成 | **⑦ Credits 账本与计费**：积分钱包 + 流水（`wallets` / `credit_ledger`）、hold → 按 tokens 结算 / 失败取消中断退回、余额 0 禁止 Agent、Mock 充值码（`ADMIN_TOKEN`）；真实 Stripe Checkout / 订阅周期 / 发票 / 退款 / 每日赠送 credits 留 Phase 2 | 与已有 `quotas`、`runs.cost_est` 天然衔接，为商业化铺路（ADR-004） | 配置 `STRIPE_*` 凭据后接 Phase 2；运营可调 `CREDIT_TOKEN_UNIT` / `CREDIT_HOLD_*` |
| P2 | ⑧ 版本 diff（行级 LCS）；Discover / Remix 与模板 | 发布前对比与社区分发，提升留存与传播 | 依赖 ⑤ 的定向修改体验 |
| P2 | ⑨ 限流 / 配额迁 Redis、外部 APM、缓存与读视图 | 多实例与可观测的规模化补课 | 流量触发；当前单实例足够 |
| 暂不做 | 多模态（视频 / 图像 / PPT / 3D）、增长 Agent（SEO / Ads）、多文件工程 + 后端生成 + 真实沙箱（WebContainers / E2B）、OIDC / 协作 / Stripe、微服务 / K8s | 超出「单文件应用生成」的边界，会稀释主线；每条都应等地基（③ 队列、权限、计费）就绪后再开 | 触发条件：用户 / 数据证明需要 |

---

> 本文只做摘要；细节、验收标准与风险见 [nucleus-v1.0-立项文档.md](nucleus-v1.0-立项文档.md)。
