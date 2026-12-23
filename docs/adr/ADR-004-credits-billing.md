# ADR-004：商业化 Phase 1（积分钱包 / 账本 / 冻结-结算-退回 / Mock 支付）

| 项 | 内容 |
|---|---|
| 状态 | 已定（Phase 1 已落地）· 2026-12-22 |
| 关联 | [ADR-002 契约](ADR-002-agent-progressive-delivery-contracts.md) · [ADR-003 基础设施](ADR-003-infrastructure-hardening.md) · [立项文档](../04-立项文档.md) |

**背景**：v1.0 初版只有免费每日次数配额（`quotas`）+ 内部成本估算（`runs.cost_est`），缺少商业化能力。LLM 调用有真实成本，公开可访问的原型也不能让任意访客无限制消耗额度。本 ADR 记录 Phase 1（不依赖真实支付凭据、可上线 / 演示 / 测试）的实现与边界；真实收款（Stripe Checkout / Subscription / Webhook）留 Phase 2。

![积分计费生命周期](../diagrams/adr-004-credit-flow.svg)

*图：准入 hold 后的三条收口路径与按 runId 幂等的账本写入。*

## 1. 决策

### 1.1 数据模型（迁移 `003_billing`）

| 表 | 字段 | 约束 |
|---|---|---|
| `wallets` | `owner` PK、`balance`（整数积分，默认 0）、`updated_at` | 每 owner 一个钱包；新 owner 初始余额 **0** |
| `credit_ledger` | `id` PK、`owner`、`type`（`recharge / hold / settle / refund`）、`amount`（带符号）、`balance_after`、`ref_id`、`meta_json`、`created_at` | `UNIQUE(owner, type, ref_id)` 幂等；`INDEX(owner, created_at)` |

- 原子记账 `Store.applyCreditEntry`：SQLite `BEGIN IMMEDIATE` 事务校验余额 / 写钱包 / 写流水；PG 单语句 CTE（`UPDATE wallets ... WHERE balance + amount >= 0 RETURNING balance` + `INSERT credit_ledger ... SELECT FROM upd`），唯一冲突回滚并返回已有记录；负数（hold）余额不足时不生效、不写流水。
- `refId`：`hold / settle / refund` = 一次用户动作的 `runId`；`recharge` = Mock 订单号 `recharge:<owner8>:<uuid>`（meta 记 `packageId / provider / providerRef / amountCents / currency`，**不存充值码**）。

### 1.2 计费模型：hold → settle / refund

- **计量**：1 积分 = `CREDIT_TOKEN_UNIT` tokens（默认 1000）；实际消耗 = `ceil((prompt_tokens + completion_tokens) / unit)`，来自服务端 `runs` 实际用量。
- **hold 预估**（按动作覆盖整轮，env 可覆盖）：规划 `CREDIT_HOLD_PLANNING=8`；fast `CREDIT_HOLD_FAST=32`；构建 `CREDIT_HOLD_BUILD=24`；迭代 `CREDIT_HOLD_EDIT=16`；修复 `CREDIT_HOLD_HEAL=16`；探测兜底 `CREDIT_HOLD_PROBE=8`。
- **生命周期**：
  1. 准入（`POST /projects`、`/plan`、`/messages`、`/heal` 及无 hold 的 `/probe` 兜底）调用 `holdCredits` 冻结预估积分；余额不足（含 0）→ **402 `INSUFFICIENT_CREDITS`**，不产生任何副作用（不建项目 / 不迁移状态 / 不占幂等键）。
  2. worker 在 job 结束时按 `done` 判定：`done(verifying)` 保留 hold 等待 probe 收口；`done(ready)` / `done(awaiting_approval)` 调 `settleRunCredits`（汇总该 `runId` 全部 runs tokens，上限 hold，退回差额写 `settle` 流水）；失败 / 取消 / 中断 / 自愈熔断（含 error 事件）调 `refundRunCredits` 全额退回（写 `refund` 流水）。
  3. reaper 回收非终态项目时按 `active_run_id` 同步全额退回 hold；`settle / refund` 按 `runId` 幂等，重复 hold 不二次扣减。
- **为什么按 run 结算**：一次用户动作可能跨多个 job（build → probe → heal），`runId` 串联全部阶段；run 级 hold 避免「构建花光余额后 probe 被 402 卡住导致悬挂」。
- **与每日配额并存**：`quotas`（默认 20 次/日）继续作为防滥用上限；种子项目（`is_seed` / `owner='seed'`，仅 `ALLOW_SEED=1`）跳过计费。

### 1.3 充值（Phase 1 Mock Payment Provider）

- **充值码 = `ADMIN_TOKEN`**：`POST /api/billing/recharge { code, packageId }` 用 `timingSafeEqual` 校验；错误 → 401 `UNAUTHENTICATED`；未配置 `ADMIN_TOKEN` → 503；充值码不落库、不记录、不回显。
- **套餐**（`src/lib/billing/pricing.ts`）：`starter` 100 积分 ¥9.90、`standard` 500 积分 ¥39.90、`pro` 1200 积分 ¥79.90（Mock 支付不产生真实扣款）。
- **防爆破**：每 IP 每小时最多 `RECHARGE_RATE_LIMIT_PER_HOUR`（默认 20）次充值尝试（复用 DB 限流桶，超限 429 + `Retry-After`）。
- **Provider 抽象**：`PaymentProvider { id; verifyRechargeCode?; createRecharge }`；当前 `MockPaymentProvider`；Phase 2 Stripe 适配器只需实现同一接口，入账继续走 `applyCreditEntry(type='recharge')`。

### 1.4 API / UI

- 新增：`GET /api/billing/summary` → `{ balance, tokenUnit, packages, ledger[] }`；`POST /api/billing/recharge` → `{ ok, balance, credited, package, entry }`；`/billing` 页面（余额 / 套餐 / 充值码 / 流水）；首页与工作台顶部「积分 / 充值」入口。
- 新增 additive ErrorCode `INSUFFICIENT_CREDITS`（402）；`src/lib/view/copy.ts` 增加用户向文案，客户端 402 提示前往充值。

## 2. 契约增量（全部为加法）

- 表：`wallets`、`credit_ledger`（`MIGRATION_VERSION = '003_billing'`）。
- `ErrorCode`：`INSUFFICIENT_CREDITS`（402）；路由 `/api/billing/summary`、`/api/billing/recharge`、`/billing`；生成类路由增加 402 准入分支。
- 环境变量：`CREDIT_TOKEN_UNIT`、`CREDIT_HOLD_PLANNING / FAST / BUILD / EDIT / PROBE / HEAL`、`RECHARGE_RATE_LIMIT_PER_HOUR`；`ADMIN_TOKEN` 兼作 Mock 充值码。

## 3. 代价与边界

- **仅 Mock 支付**：无真实扣款、订单表、退款、发票、订阅周期；充值码可重复使用（原型演示场景，正式上线必须更换 / 轮换 `ADMIN_TOKEN`）。
- **无免费额度**：新 owner 余额 0，必须先充值才能使用 Agent；种子项目跳过。
- **hold 上限封顶**：实际 token 超过 hold 按 hold 封顶，不产生负余额；hold 预估需随模型 / 输出长度调 env。
- **按 token 结算、无单价分层**：prompt / completion 同权；多模型定价、订阅套餐、阶梯价、代金券、每日赠送留后续。
- **失败全额退回**：业务失败 / 取消 / 中断 / 熔断即使已消耗部分 tokens 也全额退回（产品选择：优先用户体验）。
- **Phase 2**：Stripe Checkout / Subscription + Webhook 验签与幂等（`STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` / `STRIPE_PRICE_*`），补订单 / 订阅 / 发票 / 退款。

## 4. 验证

验证记录见 [黄金集与验证](../06-golden-test-cases.md)：`pnpm golden` 36 项、`pnpm test` 146 项（含 `billing.test.ts` 6 项与双驱动钱包 / 账本契约）、`pnpm smoke` 26 项（SQLite 与 Postgres，含 402 准入与充值码）、`pnpm e2e` 25 项（含 `/billing` 错误码 → 充值 → 余额与流水）与 `pnpm build` / `typecheck` / `lint` 均通过。
