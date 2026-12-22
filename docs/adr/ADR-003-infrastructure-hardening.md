# ADR-003：基础设施硬化（任务队列 / worker / SSE 续传 / DB 限流 / APM / 缓存与读副本）

| 项 | 内容 |
|---|---|
| 状态 | 已定（v1.0.x 提前落地）· 2026-12-22 |
| 关联 | [ADR-002 契约](ADR-002-agent-progressive-delivery-contracts.md) · [立项文档 §5](../nucleus-v1.0-立项文档.md) · [agent-architecture.md](../agent-architecture.md) |

**背景**：v1.0 主链路采用同步 SSE + 进程内限流，把「任务队列 / worker / SSE 断线续传、Redis/DB 限流、外部 APM、缓存与读副本」列为 v1.2–v1.4。系统稳定性是长期成本项——越晚把「执行解耦 / 事件持久化 / 计数落库 / 观测出口 / 读扩展边界」抽出来，后期改动面越大。本 ADR 记录在不破坏 ADR-002 冻结契约前提下的提前落地与边界。

## 1. 决策

### 1.1 持久化任务队列 + worker + SSE 断线续传

- **新表（迁移 `002_infra`）**：
  - `jobs`：`id, project_id, run_id, kind, payload_json, status(queued/running/succeeded/failed/cancelled), attempts, max_attempts(默认 2), available_at, lease_expires_at, worker_id, cancel_requested, last_error, created_at, updated_at`；索引 `(status, available_at, created_at)`、`(project_id, created_at)`、`(run_id)`。
  - `run_events`：`id`（全局单调递增，SQLite AUTOINCREMENT / PG SERIAL）、`project_id, run_id, type, payload`（完整 SSE 事件 JSON）、`created_at`；索引 `(project_id, id)`、`(run_id, id)`、`(created_at)`。reaper 惰性清理超过 `SSE_EVENT_RETENTION_MS`（默认 7 天）的事件。
- **原子领取与租约**：`Store.claimJob`（SQLite 单语句 `UPDATE ... RETURNING`；PG `FOR UPDATE SKIP LOCKED`）原子置 `running`、`attempts+1`、写 `worker_id/lease_expires_at`；`heartbeatJob` 续租并返回 `cancelRequested`（租约丢失/任务被接管 → worker abort）；租约过期且超过 `maxAttempts` 标 `failed(lease expired)`，未超限可被其他 worker 重新领取（at-least-once）。
- **任务种类**：`planning / build / replan / edit / probe / heal`；路由完成参数校验、幂等、准入与 CAS 状态迁移后**入队任务**，worker 从 Store 读取最新项目/版本/计划并调用既有 orchestrator 函数（状态机与 CAS fencing 不变，仍由 `active_run_id` 保证唯一写者）。路由在入队前写入的 `project / plan_approved` 作为 preEvents 落事件日志，保证顺序。
- **worker 形态**：
  - 默认 Web 进程内联 worker（`ensureWorkerStarted()`，首次入队/订阅时惰性启动；`INLINE_WORKER_DISABLED=1` 可关闭）；
  - 独立 worker 进程：`pnpm worker`（`scripts/worker.ts`，`WORKER_CONCURRENCY` 可多循环；与 Web 共用 Store 与原子 claim，多副本安全）。
  - 心跳间隔 `WORKER_HEARTBEAT_MS`（默认 5s）、租约 `WORKER_LEASE_MS`（默认 5min）、轮询 `WORKER_POLL_MS`（默认 100ms）。
- **SSE 协议只加不改**：事件 JSON 封套 `{v:1, ts, type, …}` 不变；帧格式增加 SSE 标准 `id: <eventId>` 行（可忽略），`data:` 行保持原样；新增心跳注释帧 `: ping`。客户端断开只停止订阅，不取消后台任务。
- **断线续传**：新增 `GET /api/projects/:id/events`（`Last-Event-ID` 头或 `?after=<eventId>` 回放并继续跟随；`?run=<runId>` 无游标时从该 run 第一条事件回放；都不传从最新事件之后跟随）。前端 `WorkspaceClient` 在非终态且无本地活跃流时用 `streamProjectEvents` 订阅事件 + `Last-Event-ID` 续传，保留 5s 详情轮询兜底。
- **显式取消**：新增 `POST /api/projects/:id/cancel`（owner 校验 → 置 `jobs.cancel_requested=1` → 进程内立即 abort 当前 worker，跨进程由心跳感知）；worker 收口走既有 `finalizeFailure(CANCELLED)`：CAS → `ready`（保留旧版本）/`error` + 配额返还 + `error(CANCELLED)` / `done` 事件。与网络断流解耦。

### 1.2 DB 限流（替代进程内计数）

- 新表 `rate_limits(bucket PK, count, reset_at, updated_at)`（索引 `reset_at`）；`Store.hitRateLimit` 用 `INSERT ... ON CONFLICT(bucket) DO UPDATE SET count = count + 1 RETURNING count, reset_at` 原子累加固定窗口桶（每 IP 每小时窗口 + 全站 UTC 自然日窗口）。
- `src/lib/rate-limit.ts` 改为 async + Store 计数；`Retry-After` 按窗口剩余秒数计算；旧桶由 reaper 清理（`pruneRateLimits`）。多实例 / 重启后计数一致。
- 如需更高吞吐，替换边界唯一：`Store.hitRateLimit`（可换 Redis INCR + EXPIRE），路由与业务无需改动。

### 1.3 外部 APM（OTLP/HTTP JSON，零 SDK 依赖）

- `src/lib/apm.ts`：配置 `APM_OTLP_ENDPOINT` 启用，向 OTLP/HTTP JSON 端点导出 span（`APM_SERVICE_NAME` / `APM_TIMEOUT_MS`）；**未配置时全 no-op**；导出 fire-and-forget + 超时 + 静默失败，不阻塞主链路。
- 埋点：`job.execute`（worker 任务，含 job kind/attempt/status）、`llm.chat`（`callLLM`，含 model/purpose/tokens/duration/ttft/cost）、`tool.*`（`recordToolRun`：html.validate / runtime.probe 等）。
- `traceId` 优先复用业务 `runId`（UUID 去横线为 32 hex），同一用户动作的 job → LLM → 工具 span 可串联；属性只放摘要与运行元数据，不放 prompt 全文与密钥。

### 1.4 缓存与只读副本

- **缓存（可重建读视图）**：`src/lib/cache.ts` 提供进程内 TTL + LRU（`CACHE_TTL_MS` 默认 30min、`CACHE_MAX_ENTRIES` 默认 100；`getOrSet` 合并并发 miss 防击穿）。当前仅用于**不可变版本 HTML**：`GET /api/versions/:id/raw` 按 `versionId:bridge:perf` 缓存渲染结果，返回 `ETag`（`If-None-Match` → 304）与 `Cache-Control: private, max-age=60, stale-while-revalidate=300`。权威状态（project/plan/version 元数据、授权、配额、幂等、队列、事件）一律不走缓存。
- **只读副本（可选）**：`DATABASE_READ_URL`（仅 Postgres 主库时生效）+ `getReadStore()`（独立 pg Pool，`PG_READ_POOL_MAX`）；只用于容忍复制延迟的读视图——`/api/admin/runs` 报表与 Gallery 种子列表（`listSeedProjects`），副本异常自动回退主库。状态机 / 授权 / 幂等 / 队列 / 事件等读写一律走主库，保证 read-your-writes。

## 2. 契约与配置增量（全部为加法）

- 表：`jobs`、`run_events`、`rate_limits`（`MIGRATION_VERSION = '002_infra'`；ADR-002 原把 `jobs` 列为 v1.2 预留，本次提前建表，字段与语义兼容后续扩展）。
- 接口：`GET /api/projects/:id/events`、`POST /api/projects/:id/cancel`；`POST /api/projects` 响应新增 `X-Project-Id` 头（创建阶段即可取消）。
- 环境变量：`INLINE_WORKER_DISABLED`、`WORKER_*`、`SSE_EVENT_RETENTION_MS`、`SSE_HEARTBEAT_MS`、`SSE_MAX_DURATION_MS`、`CACHE_TTL_MS`、`CACHE_MAX_ENTRIES`、`DATABASE_READ_URL`、`PG_READ_POOL_MAX`、`APM_OTLP_ENDPOINT`、`APM_SERVICE_NAME`、`APM_TIMEOUT_MS`（见 `.env.example`）。
- 脚本：`pnpm worker`（独立 worker 进程）。

## 3. 代价与边界

- **worker 生命周期**：Serverless 函数可能随请求结束被冻结/回收，长任务应使用常驻容器（Render Web Service / Docker）或独立 worker 进程；内联 worker 为单进程并发 1（可用 `WORKER_CONCURRENCY` / 多实例扩展）。
- **at-least-once**：worker 崩溃后租约过期可被重领，任务可能重新执行；状态迁移仍由 `active_run_id` CAS 唯一写者兜底，业务错误不自动重试（仅基础设施级租约重试 ≤ `maxAttempts`），极端情况下可能产生重复版本，后续可用作业步骤账本收敛。
- **限流仍为固定窗口**：非滑动窗口；Redis 未在本仓库强制引入，替换边界已收敛到 `Store.hitRateLimit`。
- **缓存为进程内**：多实例各自缓存（不可变数据安全）；无跨实例失效广播需求（仅缓存不可变版本 HTML）。
- **读副本弱一致**：只开放报表 / Gallery 读；其它读仍走主库；副本 schema 需与主库同步迁移（`pnpm db:migrate` 指向主库）。
- **APM**：仅 OTLP/HTTP JSON 导出、无批量聚合/重试；高流量场景可加缓冲或换 OpenTelemetry SDK / Collector。
- **迁移脚本仍为单版本**（`002_infra`）；多版本化与回滚仍列 v1.4。

## 4. 验证（2026-12-22 实跑）

| 检查 | 结果 |
|---|---|
| `pnpm typecheck` / `pnpm lint` / `pnpm format:check` / `pnpm build` | ✅ |
| `pnpm test`（含新增 infra 单测：限流 / 缓存 / APM / 队列 worker / store 契约扩展） | ✅ 123 项 |
| `pnpm golden` | ✅ 36 项 |
| `pnpm smoke`（mock，SQLite，新 schema 002 + 队列 worker + 事件回放） | ✅ 22 项 |
| `pnpm smoke`（mock，Postgres / PGlite，`PG_POOL_MAX=1`） | ✅ 22 项 |
| `pnpm e2e`（22 项，含停止生成 → cancel API 收口链路） | ✅ 22 项 |
