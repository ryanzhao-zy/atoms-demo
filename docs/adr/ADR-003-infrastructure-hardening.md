# ADR-003：基础设施硬化（队列 / worker / SSE 续传 / DB 限流 / APM / 缓存与读副本）

| 项 | 内容 |
|---|---|
| 状态 | 已定（v1.0.x 提前落地）· 2026-12-22 |
| 关联 | [ADR-002 契约](ADR-002-agent-progressive-delivery-contracts.md) · [立项文档](../04-立项文档.md) · [Agent 架构](../05-agent-architecture.md) |

**背景**：v1.0 初版采用同步 SSE + 进程内限流，把任务队列 / worker / SSE 断线续传、DB 限流、外部 APM、缓存与读副本列为 v1.2–v1.4。执行解耦、事件持久化、计数落库、观测出口与读扩展边界越晚抽取，后期改动面越大；本 ADR 记录在不破坏 ADR-002 冻结契约前提下的提前落地与边界。

![队列、worker 与事件流](../diagrams/adr-003-queue-flow.svg)

*图：请求入队 → worker 领取执行 → 事件流返回客户端；断线续传、显式取消与租约重领见图下三张卡片。*

## 1. 决策

### 1.1 持久化任务队列 + worker + SSE 断线续传（迁移 `002_infra`）

- **表**：`jobs`（`id, project_id, run_id, kind, payload_json, status, attempts, max_attempts, available_at, lease_expires_at, worker_id, cancel_requested, last_error, created_at, updated_at`；索引 `(status, available_at, created_at)` / `(project_id, created_at)` / `(run_id)`）；`run_events`（全局递增 `id`、`project_id, run_id, type, payload, created_at`；索引 `(project_id, id)` / `(run_id, id)` / `(created_at)`；超过 `SSE_EVENT_RETENTION_MS` 默认 7 天由 reaper 惰性清理）。
- **原子领取与租约**：`Store.claimJob`（SQLite `UPDATE ... RETURNING`；PG `FOR UPDATE SKIP LOCKED`）置 `running`、`attempts+1`、写 `worker_id / lease_expires_at`；`heartbeatJob` 续租并返回 `cancelRequested`（租约丢失或被接管 → abort）；租约过期未超 `maxAttempts` 可被其他 worker 重领（at-least-once），超限标记 `failed(lease expired)`。
- **任务种类**：`planning / build / replan / edit / probe / heal`；路由完成参数校验、幂等、准入与 CAS 迁移后入队，worker 读最新状态调用既有 orchestrator 函数（状态迁移仍由 `active_run_id` CAS 唯一写者）；入队前的 `project / plan_approved` 作为 preEvents 落日志，保证事件顺序。
- **worker 形态**：默认 Web 内联 worker（`ensureWorkerStarted()`，`INLINE_WORKER_DISABLED=1` 可关闭）；独立进程 `pnpm worker`（`WORKER_CONCURRENCY` 多循环，多副本安全）。窗口：心跳 `WORKER_HEARTBEAT_MS`（默认 5s）、租约 `WORKER_LEASE_MS`（5min）、轮询 `WORKER_POLL_MS`（100ms）。
- **SSE 只加不改**：事件封套 `{v:1, ts, type, …}` 不变；帧增加标准 `id: <eventId>` 行与心跳注释 `: ping`；客户端断开只停订阅，不取消任务；`GET /api/projects/:id/events` 支持 `Last-Event-ID` / `?after` / `?run` 回放并继续跟随；前端非终态且无本地活跃流时自动续传（保留 5s 详情轮询兜底）。
- **显式取消**：`POST /api/projects/:id/cancel`（owner 校验 → 置 `cancel_requested=1` → 进程内立即 abort 当前 worker，跨进程由心跳感知）→ `finalizeFailure(CANCELLED)`：CAS 到 `ready`（保留旧版本）/ `error` + 配额 / 积分退回 + 事件 `error(CANCELLED)` / `done`。与网络断流解耦。

### 1.2 DB 限流（替代进程内计数）

- 表 `rate_limits(bucket PK, count, reset_at, updated_at)`（索引 `reset_at`）；`Store.hitRateLimit` 原子累加固定窗口桶（每 IP 每小时 + 全站 UTC 自然日），`Retry-After` 按窗口剩余秒计算，旧桶由 reaper 清理。
- 多实例 / 重启计数一致；更高吞吐的唯一替换边界是 `Store.hitRateLimit`（可换 Redis INCR + EXPIRE）。

### 1.3 外部 APM（OTLP/HTTP JSON，零 SDK 依赖）

- `src/lib/apm.ts`：配置 `APM_OTLP_ENDPOINT` 启用（`APM_SERVICE_NAME` / `APM_TIMEOUT_MS`），未配置全 no-op；导出 fire-and-forget + 超时 + 静默失败。
- 埋点：`job.execute`、`llm.chat`、`tool.*`；`traceId` 优先复用 `runId`（去横线 32 hex），同一动作的 job → LLM → 工具 span 可串联；属性只放摘要与运行元数据，不放 prompt 全文与密钥。

### 1.4 缓存与只读副本

- **缓存**：`src/lib/cache.ts` 进程内 TTL + LRU（`CACHE_TTL_MS` 默认 30min、`CACHE_MAX_ENTRIES` 默认 100；`getOrSet` 合并并发 miss）。仅用于不可变版本 HTML（`/api/versions/:id/raw`，按 `versionId:bridge:perf` 缓存渲染结果，`ETag` / 304 + `Cache-Control: private, max-age=60, stale-while-revalidate=300`）；权威状态一律不走缓存。
- **只读副本（可选）**：`DATABASE_READ_URL`（仅 Postgres 主库时生效）+ `getReadStore()`（`PG_READ_POOL_MAX`）；只用于容忍延迟的 `/api/admin/runs` 报表与 Gallery 种子列表，副本异常自动回退主库；其余读写走主库保证 read-your-writes。

## 2. 契约与配置增量（全部为加法）

- 表：`jobs`、`run_events`、`rate_limits`（`MIGRATION_VERSION = '002_infra'`；ADR-002 原把 `jobs` 列为 v1.2 预留）。
- 接口：`GET /api/projects/:id/events`、`POST /api/projects/:id/cancel`；`POST /api/projects` 响应新增 `X-Project-Id` 头（创建阶段即可取消）。
- 环境变量：`INLINE_WORKER_DISABLED`、`WORKER_*`、`SSE_EVENT_RETENTION_MS`、`SSE_HEARTBEAT_MS`、`SSE_MAX_DURATION_MS`、`CACHE_TTL_MS`、`CACHE_MAX_ENTRIES`、`DATABASE_READ_URL`、`PG_READ_POOL_MAX`、`APM_OTLP_ENDPOINT`、`APM_SERVICE_NAME`、`APM_TIMEOUT_MS`（见 `.env.example`）。

## 3. 代价与边界

- **worker 生命周期**：Serverless 可能随请求冻结 / 回收，长任务应使用常驻容器或独立 worker；内联 worker 单进程并发 1。
- **at-least-once**：租约过期可重领，业务错误不自动重试（仅基础设施级租约重试 ≤ `maxAttempts`），极端情况可能重复版本；步骤账本 / exactly-once 留后续。
- **限流 / 缓存 / APM**：固定窗口非滑动；缓存为进程内（仅不可变数据）；APM 仅 OTLP/HTTP JSON 导出、无批量聚合 / 重试 / 告警。
- **读副本弱一致**：只开放报表 / Gallery 读；副本 schema 需随主库迁移。
- **迁移**：脚本仍为单版本（当前最终版本 `006_server_verify`，含本 ADR 的 `002_infra`）；多版本化与回滚留后续。

## 4. 验证

验证记录见 [黄金集与验证](../06-golden-test-cases.md)：`pnpm golden` 36 项、`pnpm test` 185 项（含限流 / 缓存 / APM / 队列 worker / 双驱动仓储契约）、`pnpm smoke` 27 项（SQLite 与 Postgres，含队列 worker + 事件回放 + 取消）、`pnpm e2e` 25 项（含 `/cancel` 链路）与 `pnpm build` / `typecheck` / `lint` 均通过。
