# ADR-004：商业化 Phase 1（积分钱包 / 账本 / 计费冻结-结算-退回 / Mock 支付）

| 项 | 内容 |
|---|---|
| 状态 | 已定（Phase 1 已落地）· 2026-12-22 |
| 关联 | [ADR-002 契约](ADR-002-agent-progressive-delivery-contracts.md) · [ADR-003 基础设施](ADR-003-infrastructure-hardening.md) · [立项文档 §5](../nucleus-v1.0-立项文档.md) |

**背景**：v1.0 只有免费每日次数配额（`quotas`）+ 内部成本估算（`runs.cost_est`），缺少商业化关键能力——Credits 账本与计费（ADR-002 原列 v1.2）。LLM 调用有真实成本：Demo 也不能让任意访客无限制消耗额度。本 ADR 记录 Phase 1（不依赖真实支付凭据即可上线/演示、可测试）的实现与边界；真实收款（Stripe Checkout / Subscription / Webhook）留 Phase 2。

## 1. 决策

### 1.1 数据模型（迁移 `003_billing`）

| 表 | 字段 | 约束 |
|---|---|---|
| `wallets` | `owner` PK、`balance`（整数积分，默认 0）、`updated_at` | 每 owner 一个钱包；新 owner 初始余额 **0** |
| `credit_ledger` | `id` PK、`owner`、`type`（`recharge` / `hold` / `settle` / `refund`）、`amount`（带符号余额变动）、`balance_after`、`ref_id`、`meta_json`、`created_at` | 唯一索引 `(owner, type, ref_id)` 作为幂等键；索引 `(owner, created_at)` |

- 原子记账 `Store.applyCreditEntry`：SQLite 事务（`BEGIN IMMEDIATE`）内校验余额/写钱包/写流水；PostgreSQL 用单语句 CTE（`UPDATE wallets ... WHERE balance + amount >= 0 RETURNING balance` + `INSERT credit_ledger ... SELECT FROM upd`），唯一冲突（`23505`）回滚并返回已有记录（幂等）。负数（hold）余额不足时 **不生效、不写流水**。
- `refId` 语义：`hold / settle / refund` = 一次用户动作的 `runId`；`recharge` = Mock 订单号 `recharge:<owner8>:<uuid>`（meta 记录 `packageId / provider / providerRef / amountCents / currency`，**不存充值码**）。

### 1.2 计费模型：hold → settle / refund

- **计量单位**：1 积分 = `CREDIT_TOKEN_UNIT` tokens（默认 1000）；实际消耗 = `ceil((prompt_tokens + completion_tokens) / unit)`，来自服务端 `runs` 实际用量（非模型自报）。
- **hold 预估（按一次用户动作覆盖整轮，可由 env 覆盖）**：
  - review 规划 `CREDIT_HOLD_PLANNING=8`；fast（规划+构建+探测）`CREDIT_HOLD_FAST=32`；build（构建+探测+自动自愈）`CREDIT_HOLD_BUILD=24`；edit `CREDIT_HOLD_EDIT=16`；heal `CREDIT_HOLD_HEAL=16`；probe 兜底 `CREDIT_HOLD_PROBE=8`。
- **生命周期**：
  1. 准入（`POST /projects`、`/plan`、`/messages`、`/heal`，以及无 hold 的历史 `/probe` 兜底）调用 `holdCredits` 原子冻结预估积分；余额不足（含 0）→ **402 `INSUFFICIENT_CREDITS`**，不产生任何副作用（不建项目 / 不迁移状态 / 不占幂等键）。
  2. worker 在一次 job 结束时按 `done` 事件判定：`done(verifying)` 保留 hold（等待后续 probe 收口）；`done(ready)` / `done(awaiting_approval)` → `settleRunCredits`（汇总该 `runId` 全部 runs 的 tokens 结算，上限为 hold，退回 `hold - actual` 写 `settle` 流水）；失败 / 取消 / 中断 / 自愈熔断（含 error 事件）→ `refundRunCredits` **全额退回 hold**（写 `refund` 流水）。
  3. 非终态超时由 reaper 回收时，按被回收项目的 `active_run_id` 同步全额退回 hold（`reapStaleProjects` 返回 `runId`）。
  4. `settle` / `refund` 按 `runId` 幂等：已存在 settle 或 refund 时不重复记账；重复 hold（同 runId）幂等命中不二次扣减。
- **为什么按 run 而非按 job 结算**：一次用户动作可能跨多个 job（build → probe → heal），`runId` 是串联全部 stages/runs 的唯一令牌；run 级 hold 覆盖探测/自愈阶段，避免「构建花光余额后 probe 被 402 卡住导致项目悬挂」。fast 模式规划与构建同属一个 run，hold 相应更大（32）。
- **每日次数配额保留**：`quotas`（默认 20 次/日）继续作为防滥用上限，与积分余额双重准入；积分扣完不影响配额返还语义（失败/取消/中断仍同时返还次数与积分冻结）。种子项目（`is_seed` / `owner='seed'`，仅 `ALLOW_SEED=1` 的管理操作）跳过计费。

### 1.3 充值（Phase 1 Mock Payment Provider）

- **充值码 = `ADMIN_TOKEN`**：`POST /api/billing/recharge { code, packageId }` 用常量时间比较（`timingSafeEqual`）校验 `code === ADMIN_TOKEN`；错误 → 401 `UNAUTHENTICATED`；未配置 `ADMIN_TOKEN` → 503；充值码不落库、不记录、不回显。
- **套餐**（`src/lib/billing/pricing.ts`）：`starter` 100 积分 ¥9.90、`standard` 500 积分 ¥39.90、`pro` 1200 积分 ¥79.90（Mock 支付不产生真实扣款）。
- **防爆破**：每 IP 每小时最多 `RECHARGE_RATE_LIMIT_PER_HOUR`（默认 20）次充值尝试，复用 DB 限流桶（`rate:recharge:<ip>:<hour>`，超限 429 + `Retry-After`）。
- **Provider 抽象**（`src/lib/billing/providers.ts`）：`PaymentProvider { id; verifyRechargeCode?; createRecharge }`；当前 `MockPaymentProvider` 校验充值码并生成 `orderId / providerRef`。Phase 2 的 Stripe 适配器只需实现同一接口（Checkout Session + Webhook），入账继续调用 `applyCreditEntry(type='recharge')`，账本与结算逻辑不变。

### 1.4 API / UI

- 新增接口：
  - `GET /api/billing/summary` → `{ balance, tokenUnit, packages, ledger[] }`（按匿名 owner cookie 隔离；解析 meta）
  - `POST /api/billing/recharge { code, packageId }` → `{ ok, balance, credited, package, entry }`
- 新增 `/billing` 页面（`BillingClient`）：余额、套餐选择、充值码输入、错误/成功提示、充值 / 冻结 / 结算退回 / 失败退回流水；首页与工作台顶部提供「积分 / 充值」入口。
- 新增 additive ErrorCode `INSUFFICIENT_CREDITS`（HTTP 402）；`src/lib/view/copy.ts` 增加用户向文案；客户端收到 402 时提示前往充值。

## 2. 契约增量（全部为加法）

- 表：`wallets`、`credit_ledger`（`MIGRATION_VERSION = '003_billing'`；ADR-002 原把 `credit_ledger` 列为 v1.2 预留，本次提前落地）。
- `ErrorCode`：`INSUFFICIENT_CREDITS`（402）。
- 路由：`/api/billing/summary`、`/api/billing/recharge`、`/billing` 页面；现有生成类路由增加 402 准入分支。
- 环境变量：`CREDIT_TOKEN_UNIT`、`CREDIT_HOLD_PLANNING / FAST / BUILD / EDIT / PROBE / HEAL`、`RECHARGE_RATE_LIMIT_PER_HOUR`；`ADMIN_TOKEN` 兼作 Mock 充值码。

## 3. 代价与边界

- **仅 Mock 支付**：无真实扣款、无订单表、无退款/发票/订阅周期；充值码可重复使用（Demo 场景，正式上线必须更换/轮换 `ADMIN_TOKEN`）。
- **无免费额度**：新 owner 余额 0，必须充值码充值后才能使用 Agent（按需求：真实 LLM 成本受控）；种子项目跳过。
- **hold 上限封顶**：实际 token 超过 hold 时按 hold 封顶（不产生负余额）；hold 预估需随模型/输出长度调整（env 可配）。
- **按 token 结算，无单价分层**：prompt / completion 同价（1 token 同权）；多模型定价、订阅套餐、阶梯价、代金券、每日赠送 credits 留后续。
- **失败全额退回**：业务失败 / 取消 / 中断 / 自愈熔断即使已消耗部分 tokens 也全额退回 hold（产品选择，优先用户体验）。
- **Phase 2**：接 Stripe Checkout / Subscription + Webhook 验签与幂等（`STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` / `STRIPE_PRICE_*`），补订单表/订阅状态/发票/退款。

## 4. 验证（2026-12-22 实跑）

| 检查 | 结果 |
|---|---|
| `pnpm typecheck` / `pnpm lint` / `pnpm format:check` / `pnpm build` | ✅ |
| `pnpm test`（新增 `src/lib/billing/billing.test.ts` 6 项 + store 契约钱包/账本双驱动） | ✅ 129 项 |
| `pnpm golden` | ✅ 36 项 |
| `pnpm smoke`（mock，SQLite；新增余额 0 → 402、充值码校验/入账/流水） | ✅ 24 项 |
| `pnpm smoke`（mock，Postgres / PGlite，`PG_POOL_MAX=1`） | ✅ 24 项 |
| `pnpm e2e`（新增 /billing 错误码→充值→余额到账与流水校验） | ✅ 23 项 |
