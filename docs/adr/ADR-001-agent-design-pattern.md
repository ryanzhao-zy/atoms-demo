# ADR-001：Agent 设计模式选型

| 项 | 内容 |
|---|---|
| 状态 | 已定（v1.0） |
| 日期 | 2026-12-21 |
| 关联 | [agent-architecture.md](../agent-architecture.md)（架构方案）· [ADR-002](ADR-002-agent-progressive-delivery-contracts.md) · [nucleus-v1.0-立项文档.md](../nucleus-v1.0-立项文档.md) · [atoms-product-research.md](../atoms-product-research.md) |

## 1. 需求与目标（Atoms）

| 类别 | 事实 | 架构要求 |
|---|---|---|
| 用户需求 | 一个想法 → 能上线、能收钱的产品；用户不会写代码，需要「拥有一支团队」且有掌控感；上线后还要继续改、继续增长；需求形态差异巨大（网站 / SaaS / 游戏 / 视频 / PPT / 看板…） | 目标驱动的规划与分解；Lead + 专业分工；按需组队与模型路由；HITL 与可回退 |
| 任务特性 | 长时程、步骤不确定（读文件 / 写代码 / 跑终端 / 看渲染 / 修错 / 部署）；失败是常态（官方提示不能保证推断未说明需求、不能保证每次改对、长对话会丢上下文）；结果可客观验证；需操作真实资源（DB / 存储 / OIDC / Stripe / 域名 / GA4 / Ads / Connectors） | 带工具的 agentic loop（Plan → Act → Observe → Repair）；验证作为工具/观察；资源编排 |
| 商业目标 | 可信交付；成本 / 时延 / 质量经济性（credits、per-message 用量、Race 仅 Max、小修走单路、21+ 模型路由）；平台化与规模化 | 验证/修复 + 择优；按需激活；模型路由与预算熔断；可扩展的工具/技能/资源注册；可观测与计费 |

## 2. 结论：Atoms 的 Agent 模式

> **分层多 Agent 团队（Lead 驱动、专家按需上场），每个 Agent 内部是 `Plan → Act → Observe → Repair` 的工具循环；团队层通过共享项目工作区 + 显式 handoff 协作；外层是 Human-in-the-Loop 审批 + 验证/修复 + Race 择优 + 模型路由/计费的治理闭环。**
>
> Atoms 是强自治的 Agent 系统；v1.0 实现同一范式的**受约束版（bounded multi-agent）**：节点是 Agent（模型决策 + 工具 + 观察-修复循环），编排是 harness（状态机 + 边界 + 判定）——**模型决定写什么、怎么修；harness 决定流程、是否通过与何时停止**。

| 需求 | Atoms 对应（官方可见） | 模式 |
|---|---|---|
| 目标驱动规划 | Mike 出 brief、plan → delegate → implement → validate、Build / Plan 模式 | Agentic planning |
| 多 Agent 团队 / 按需 | 8 个角色；Mike @ 指派专家；Team Mode；Specialized sub-agents；简单任务只激活 2 个角色 | Orchestrator–Workers / Lead + Specialists |
| 工具型 loop | Activity card：读文件、写代码、跑终端、生成图片、审查渲染页面；关浏览器后任务可在云端继续 | Tool-using agentic loop |
| HITL | Mike 关键节点请审批；可编辑待办审批；Ask Human；Prompt Queue；Stop / Revert | Human-in-the-loop（interrupt / resume） |
| 验证 / 修复 / 择优 | 终端错误检测、page validation、AI Code Review、Issue Report → Resolve、build task resume、版本恢复；Race Mode 多团队并行 + 四类评分（结构 / 运行时 / 启发式 / 嵌入相似度） | Verification-and-repair + Best-of-N |
| 经济性与资源 | Atoms Router、21+ 模型、多模式切换、credits 计费；Connectors、Atoms Cloud（Agent 可请求 auth client / database / bucket、生成后端 API、协调部署） | Model routing + Tool/Resource registry |
| 记忆与观测 | 项目文件 / 计划 / 版本 / 数据 / 日志；per-message Credits usage、版本评分反馈、Analytics | Shared workspace as memory + tracing |

确定性组件（Security scan、page validation、版本快照、环境隔离）是这套 Agent 系统的 **harness / 护栏 / 工具**，不是模式本身。

## 3. v1.0 落地：同范式，按阶段裁剪能力

保留：Lead + 专家团队、模型语义决策、工具型循环、HITL、验证/修复、工作区记忆、模型路由、可观测。
裁剪：工具集收敛为可信主链路所需的最小集合；Race 与增长/多模态专家放到后续版本。

### 3.1 角色（Agent）

| 角色 | 职责（模型决策） | 工具 | 产物 |
|---|---|---|---|
| **Mike**（Team Lead） | 分诊复杂度与角色、出 brief、发起审批、汇总结果 | `project.read` | `TriageResult` + `Brief` |
| **Emma**（产品） | 把想法收敛为可执行规格 / 计划（可被用户编辑） | `project.read` | `Plan` |
| **Bob**（架构，按需） | 复杂需求的页面 / 数据 / 交互蓝图 | `project.read` | `Blueprint` |
| **Alex**（工程） | 实现；根据校验 / 探测观察结果重写或修复 | `project.read` `app.write` `html.validate` `runtime.probe` | `AppArtifact` |
| **Healer**（修复分支） | 依据错误 + 上下文定位根因并最小修复 | 同上 | `AppArtifact` |
| **editor**（迭代） | 按修改要求生成新版本 | 同上 | `AppArtifact` |

### 3.2 工具（确定性执行）

| 工具 | 类型 | 行为 |
|---|---|---|
| `project.read` | 读 | 读计划、当前版本、上轮错误、用户修改要求 |
| `app.write` | 写 | 写入候选 HTML（流式） |
| `html.validate` | 验 | 契约 9 项 + 截断检测 |
| `runtime.probe` | 验 | 隐藏 iframe（第二 origin + bridge）2.5s 捕获 `runtime-error` |
| `version.snapshot` | 写 | 由 orchestrator 在通过校验后调用；入库、切 current、可回滚 |

动作以工具调用语义表达：模型产出工具意图（如 `app.write(html)`），runner 执行白名单工具并把 `ToolResult` 回灌作为观察；修复 / 重试的内容由模型决定，harness 只做计数封顶与通过判定。

### 3.3 循环与边界

```
[Mike] 分诊/组队 → [Emma (+Bob)] 计划 → ══ HITL 审批门 ══ → [Alex] Act 生成 → Observe 校验/探测 → Repair（模型决定；≤1 重试 / ≤1 自愈）→ 快照 → 预览/迭代/发布
```

- **循环边界在 harness**：静态重试 ≤1；自愈 ≤1 次/版本（熔断）；只响应运行时错误；只修当前版本；heal 版本不再自愈；
- **模型决定**：分诊角色、计划内容、代码实现、修复方案（改什么 / 重写 / 放弃）；
- **harness 决定**：下一步节点（代码状态机）、工具白名单与执行、校验是否通过（代码 + 浏览器）、重试 / 自愈次数上限（≤1）、何时发布；
- **记忆**：项目工作区（messages / plans / versions / runs）；迭代只带当前版本 + 修改要求，不做隐式长对话记忆；
- **模型路由**：Mike / Emma / Bob → fast；Alex / Healer / editor → coder；每次调用写 `runs.model`；
- **可观测**：每个 agent step 与 tool call 写 `runs`（kind / agent / tool / model / tokens / 耗时 / TTFT / 错误码 / 成本）→ `/admin` → eval → 反哺。

### 3.4 交付约束（影响裁剪，不影响范式）

| 约束 | 裁剪 |
|---|---|
| 18–24h 有效工时 | 6 个角色、5 个工具、1 条构建/修复循环 |
| 单文件 HTML 产物 | Alex 只有 `app.write` 单文件；无终端/文件系统/数据库工具（v1.x 扩展） |
| Serverless 300s | 审批门拆成两次请求；单请求最坏 = 生成 + 1 次重试/自愈 |
| 自测单 Key / 成本 | 单团队 + 每日配额 + 熔断；Race 留 v1.1 |

## 4. 不采用的方案

| 方案 | 不采用的原因 |
|---|---|
| 单 Agent ReAct | 没有「团队」与按需专家；上下文与职责杂糅，难承载多领域专长、多模型路由与用户可感知的分工/审批 |
| 确定性 Workflow | 无法应对开放目标、长时程、不确定步骤的任务；确定性只能作为 harness/护栏 |
| 自由多 Agent 群聊 | 没有 Lead 问责与按需调度；时延与 token 膨胀；协作应靠显式 handoff + 产物 |
| Race 作为默认 | 成本与时延 ×N；Atoms 也只对 Max 开放并建议小改走单路 → 留 v1.1 可选模式 |
| 开源 Agent 框架（LangGraph.js / Mastra） | 图编排、checkpoint、interrupt 有价值，但 v1.0 只是 7 状态小图：框架学习 + SSE / Store 适配层约 3–6h，高于自研 2–4h；v1.2 出现长任务 / 断点续跑时再评估 |
| 持久化工作流平台（Inngest / Trigger.dev / Temporal） | 适合跨请求长任务、重试与人工信号，但引入账号与外部运行时；v1.0 两段请求 + SSE 已在 300s 内闭环，v1.2 再评估 |

## 5. 演进（同一范式：加角色 / 加工具 / 加模式）

| 版本 | 变化 |
|---|---|
| v1.0（本期） | 6 角色 + 5 工具 + HITL + 验证/修复 + runs/eval |
| v1.1 | Race：Alex 构建分支扇出 N 支团队并行 + 评分择优；Visual Editor：`element.edit` 工具与定向编辑分支 |
| v1.2 | 云资源工具（`cloud.data.*` `cloud.deploy.*`）与连接器；长任务异步可恢复；Credits 账本 |
| v2.0 | 增长专家（`iris` / `sarah` / `adrian` / `david`）；多模态；Alex 工具升级为真实工作区（文件系统 / 终端 / 构建 / 部署） |
