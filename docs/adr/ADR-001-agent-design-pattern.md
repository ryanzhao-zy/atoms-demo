# ADR-001：Agent 设计模式选型

| 项 | 内容 |
|---|---|
| 状态 | 已定（v1.0） |
| 日期 | 2026-12-21 |
| 关联 | [Agent 架构](../05-agent-architecture.md) · [ADR-002](ADR-002-agent-progressive-delivery-contracts.md) · [立项文档](../04-立项文档.md) · [Atoms 产品调研](../07-atoms-product-research.md) |

## 1. 背景与结论

Atoms 的可见形态是「分层多 Agent 团队（Lead 驱动、专家按需上场）+ 每个 Agent 内部 `Plan → Act → Observe → Repair` 工具循环 + 共享工作区与显式 handoff + HITL 审批 / 验证修复 / Race 治理」。这类产品的难点不在「调一次模型」，而在长时程、步骤不确定、失败是常态的任务里同时控制**质量、成本与时延**。

**结论**：v1.0 采用同一范式的**受约束版（bounded multi-agent）**——节点是 Agent（模型决策 + 工具 + 观察-修复循环），编排是 harness（状态机 + 边界 + 判定）：**模型决定写什么、怎么修；harness 决定流程、是否通过与何时停止**。

## 2. v1.0 落地

### 角色（Agent）

| 角色 | 职责（模型决策） | 工具 | 产物 |
|---|---|---|---|
| **Mike**（Team Lead） | 分诊复杂度与角色、出 brief、发起审批、汇总 | `project.read` | `TriageResult` + `Brief` |
| **Emma**（产品） | 把想法收敛为可执行规格 / 计划（可被用户编辑） | `project.read` | `Plan` |
| **Bob**（架构，按需） | 复杂需求的页面 / 数据 / 交互蓝图 | `project.read` | `Blueprint` |
| **Alex**（工程） | 实现；根据校验 / 探测观察结果重写或修复 | `project.read` `app.write` `html.validate` `runtime.probe` | `AppArtifact` |
| **Healer**（修复分支） | 依据错误 + 上下文定位根因并最小修复 | 同上 | `AppArtifact` |
| **Editor**（迭代） | 按修改要求生成新版本 | 同上 | `AppArtifact` |

### 工具（确定性执行）

| 工具 | 类型 | 行为 |
|---|---|---|
| `project.read` | 读 | 读计划、当前版本、上轮错误、用户修改要求 |
| `app.write` | 写 | 写入候选 HTML（流式） |
| `html.validate` | 验 | 契约 9 项 + 截断检测 |
| `runtime.probe` | 验 | 隐藏 iframe（第二 origin + bridge）2.5s 捕获 `runtime-error`；eval 用 Playwright |
| `version.snapshot` | 写 | 由 orchestrator 在通过校验后调用；入库、按结果切 current |

### 循环与边界

```
[Mike] 分诊/组队 → [Emma (+Bob)] 计划 → ══ HITL 审批门 ══ → [Alex] Act 生成 → Observe 校验/探测 → Repair（模型决定；≤1 重试 / ≤1 自愈）→ 快照 → 预览/迭代/发布
```

- **harness 边界**：静态重试 ≤1；自愈 ≤1 次/版本（熔断）；只响应运行时错误；只修当前版本；heal 版本不再自愈；工具白名单与输入输出契约由 runner 校验。
- **模型决定**：分诊角色、计划内容、代码实现、修复方案（改什么 / 重写 / 放弃）。
- **记忆与路由**：项目工作区（messages / plans / versions / runs）；迭代只带当前版本 + 修改要求，不做隐式长对话记忆；Mike / Emma / Bob → `fast`，Alex / Healer / Editor → `coder`（未配置 `LLM_MODEL_FAST` 时全部用 `LLM_MODEL`）。
- **可观测**：每个 agent step 与 tool call 写 `runs` → `/admin` / `/debug` → eval → 调优。

### 与 Atoms 的对照

| 维度 | Atoms（官方可见） | Nucleus v1.0 |
|---|---|---|
| 组织 | 8 角色、Team Mode、按需激活 | 6 角色按需激活（保留构建主链路角色） |
| 流程 | plan → delegate → implement → validate | 分诊 → 计划 → 审批门 → 构建 → 校验 / 探测 → 自愈 |
| HITL | 计划可编辑审批、Ask Human | 计划审批门 `review / fast`，`edit / replan / approve` |
| 可靠性 | Race 事前择优 + 生成后检查 / 修复 / 恢复 | 生成后 9 项校验 + 探测 + ≤1 次自愈（同一命题的另一种解法） |
| 工具与资源 | 终端 / 文件 / 浏览器 / Cloud / 增长工具 | 5 个确定性工具，单文件 HTML 产物；Cloud 留后续 |
| 经费 | 订阅 + credits 双轨 + Cloud 钱包 | 每日配额 + 积分钱包 / 账本 / hold→settle/refund + Mock 充值（Phase 1） |

## 3. 不采用的方案

| 方案 | 不采用原因 |
|---|---|
| 单 Agent ReAct | 没有「团队」与按需专家；上下文与职责杂糅，难承载多领域专长、模型路由与用户可感知的分工 / 审批 |
| 确定性 Workflow | 无法应对开放目标、长时程、步骤不确定的任务；确定性只应作为 harness / 护栏 |
| 自由多 Agent 群聊 | 没有 Lead 问责与按需调度；时延与 token 膨胀；协作应靠显式 handoff + 产物 |
| Race 作为默认 | 成本与时延 ×N；Atoms 也只对 Max 开放 → 留 v1.1 可选模式 |
| 开源 / 托管编排框架（LangGraph.js / Mastra / Inngest / Temporal） | v1.0 只是 7 状态小图，框架学习 + SSE / Store 适配成本更高；出现长任务 / 断点续跑时再评估 |

## 4. 演进（同一范式：加角色 / 加工具 / 加模式）

| 版本 | 变化 |
|---|---|
| v1.0（本期） | 6 角色 + 5 工具 + HITL + 验证 / 修复 + runs / eval；基础设施（队列 / worker / SSE 续传）与商业化 Phase 1 见 ADR-003 / ADR-004 |
| v1.1 | Race-lite（N=2）+ Visual Editor（`element.edit`）+ 步骤账本 / 断点续跑 |
| v1.2 | `cloud.data.*` / `cloud.deploy.*` 工具、Cloud Lite 数据集合、商业化 Phase 2（Stripe）、worker 池 / Redis 限流 |
| v2.0 | 增长专家（`iris / sarah / adrian / david`）、多模态、Alex 工具升级为真实工作区（文件系统 / 终端 / 构建 / 部署） |
