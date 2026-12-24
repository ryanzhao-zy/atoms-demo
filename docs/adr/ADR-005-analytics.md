# ADR-005：消费 token 动作的 PV / UV 埋点（精简版）

| 项 | 内容 |
|---|---|
| 状态 | 已定（v1.0.x 落地）· 2026-12-22 |
| 关联 | [ADR-004 商业化](ADR-004-credits-billing.md) · [立项文档](../04-立项文档.md) · [黄金集与验证](../06-golden-test-cases.md) |

**背景**：LLM 调用有真实成本，但原型阶段不打算接入第三方分析工具（GA / Plausible / Segment）。需求很明确：**只需要会消费 token 的动作有 PV / UV 统计**——知道创建规划、构建、重新规划、迭代、修复这些动作分别被触发多少次、多少用户在做即可。页面浏览、点击漏斗、留存、渠道等不做。

![消费 token 动作 PV / UV 埋点](../diagrams/adr-005-action-analytics.svg)

*图：5 类动作在服务端记录，聚合接口直接服务 `/admin` 的 PV / UV 表；无前端 SDK 与公开上报接口。*

## 1. 决策

### 1.1 只统计 5 类消费 token 的动作

| 动作（`name`） | 触发入口 | 说明 |
|---|---|---|
| `planning` 创建 / 规划 | `POST /api/projects` | 创建项目并启动规划（`review` 与 `fast` 都算一次） |
| `build` 批准计划并构建 | `POST /api/projects/:id/plan`（`approve / edit`） | 审批门放行后进入构建 |
| `replan` 重新规划 | `POST /api/projects/:id/plan`（`replan`） | 重新生成计划 |
| `edit` 对话迭代 | `POST /api/projects/:id/messages` | 对话驱动的版本迭代 |
| `heal` 修复（手动 / 自动） | `POST /api/projects/:id/heal` + orchestrator `runProbeResult` | 手动修复在路由准入成功后记录；探测失败触发自动自愈时在 `runProbeResult` 成功 CAS → `healing` 后记录 |

- **口径**：PV = 动作被接受的次数；UV = 去重 `owner` 数（直接复用既有匿名 `nucleus_owner` cookie，不新增访客 cookie / 前端 SDK）。
- **时间窗**：今日 / 近 N 天（默认 7，`?days=1..90`）/ 累计；**合计 UV 跨动作去重**（同一个 owner 触发多个动作只算 1）。
- **自然日**：按 `ANALYTICS_TZ_OFFSET_MINUTES` 划分，默认 `480`（UTC+8），避免 UTC 日切落在本地上午 8 点。
- **不计入**：未通过准入的请求（402 积分不足 / 409 状态冲突 / 429 限流 / 幂等重放）、种子项目（`owner='seed'`）。动作被接受后即使后续取消 / 失败仍计入（它已经发起了 token 消费动作）。

### 1.2 数据模型（迁移 `004_analytics`）

| 表 | 字段 | 索引 |
|---|---|---|
| `analytics_events` | `id` PK、`name`（动作名）、`owner`（动作发起者）、`day`（`YYYY-MM-DD` 分析时区自然日）、`created_at` | `INDEX(name, day)`、`INDEX(day, owner)`、`INDEX(created_at)` |

- `Store` 仅新增 3 个方法：`insertAnalyticsEvent`、`getActionAnalytics({ today, sinceDay, actions })`、`pruneAnalyticsEvents`；SQLite 与 PostgreSQL 双实现 + 共享契约测试。
- `getActionAnalytics` 用一条条件聚合 SQL 按动作计算今日 / 区间 / 累计的 PV 与 `COUNT(DISTINCT owner)`，并返回跨动作去重的 `overall`；空动作列表返回零值。
- 保留 180 天（`ANALYTICS_RETENTION_DAYS`），由 reaper 惰性清理。

### 1.3 采集：纯服务端 best-effort

- `src/lib/analytics/core.ts`（纯函数）：`TOKEN_ACTIONS`、`TOKEN_ACTION_LABELS`、时区自然日、`buildActionReport`（固定 5 类动作顺序，无数据补 0）。
- `src/lib/analytics/index.ts`：`recordTokenAction(store, { action, owner, now? })` 在路由准入成功 / 自动自愈开始时写入一条事件；失败吞掉，不影响主流程；`getAnalyticsReport(store, { days })` 生成管理端报告。
- **不设前端 SDK、不设公开上报接口、不记录页面浏览 / 业务漏斗 / props / IP / UA**；UV 使用既有 owner cookie。客户端无法伪造或刷埋点。
- 只提供只读聚合接口 `GET /api/admin/analytics`。

### 1.4 查询与管理端

- `GET /api/admin/analytics?days=7`（`x-admin-token` / `?token=`，`ADMIN_TOKEN` 常量时间校验，与 `/api/admin/runs` 共用 `verifyAdminRequest`；报表读优先只读副本，异常回退主库）：
  ```json
  {
    "days": 7,
    "today": "2026-12-22",
    "sinceDay": "2026-12-16",
    "tzOffsetMinutes": 480,
    "actions": [
      { "action": "planning", "today": { "pv": 2, "uv": 2 }, "range": { "pv": 2, "uv": 2 }, "total": { "pv": 2, "uv": 2 } }
    ],
    "total": { "today": { "pv": 10, "uv": 2 }, "range": { "pv": 10, "uv": 2 }, "total": { "pv": 10, "uv": 2 } }
  }
  ```
  `actions` 固定返回 5 项（`planning / build / replan / edit / heal`），无数据补 0。
- `/admin` 线上运维台新增「Token 消耗动作（PV / UV）」极小表格：动作 ×（今日 PV/UV、近 7 天 PV/UV、累计 PV/UV）+ 合计行；无图表、无筛选器。

## 2. 契约与配置增量（全部为加法）

- 表：`analytics_events`（本 ADR 引入时 `MIGRATION_VERSION = '004_analytics'`，5 列极简结构；当前迁移头已是 `006_server_verify`（ADR-006 后端沙箱验收），见 ADR-002 产物层增量）。
- 新增接口：`GET /api/admin/analytics`；`/admin` 增加 Token 消耗动作 PV / UV 表。
- 环境变量：`ANALYTICS_TZ_OFFSET_MINUTES`（默认 480）、`ANALYTICS_RETENTION_DAYS`（默认 180）；见 `.env.example`。
- 新增内部动作常量：`TOKEN_ACTIONS = ['planning', 'build', 'replan', 'edit', 'heal']`。

## 3. 代价与边界

- **有意精简**：不追踪页面浏览、点击漏斗、留存、渠道、session、A/B、实时流式聚合；未接第三方工具。需要时再扩事件表或接入 GA / ClickHouse（`analytics_events` 结构可平滑扩展）。
- **UV 为 owner cookie 口径**：清 cookie / 换浏览器算新用户；同一用户多标签算 1；无跨设备识别。
- **准入即计数**：动作被接受即记一次（后续取消 / 失败不扣回）；`fast` 创建同时完成规划与构建只记 1 次 `planning`。
- **种子项目不计入**，且每次动作只在服务端记录一条（幂等重放不重复计数）；自动自愈与手动修复都归入 `heal`。
- **自研聚合**：按需 SQL `GROUP BY` 在当前原型的数据量下足够；数据量上来后加日汇总表或导出到分析库。

## 4. 验证

验证记录见 [黄金集与验证](../06-golden-test-cases.md)：`pnpm golden` 36 项、`pnpm test` 186 项（含 `analytics.test.ts` 3 项与双驱动动作 PV/UV 契约）、`pnpm smoke` 27 项（SQLite 与 Postgres，含 5 类动作 PV/UV 报告）、`pnpm e2e` 25 项（含 `/admin` PV/UV 表）与 `pnpm build` / `typecheck` / `lint` 均通过。
