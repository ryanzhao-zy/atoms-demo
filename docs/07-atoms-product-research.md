# Atoms 产品调研

> 上一篇：[06 黄金集与验证](06-golden-test-cases.md) · 下一篇：[08 Atoms 竞品调研](08-atoms-competitive-research.md) · [文档索引](README.md)

> 目的：为 Nucleus v1.0（可信主链路 · 专业原型）立项提供对标产品的事实依据。调研日期 2026-12-21，来源为官方帮助中心 / 官网 / 官方博客 / Changelog 与公开报道；可信度标注：**【官方】**、**【媒体】**、**【第三方】**、**【自述】**。竞品横评见 [Atoms 竞品调研](08-atoms-competitive-research.md)。

## 00 一页摘要

| 维度 | 结论 |
|---|---|
| 定位 | 「用自然语言把想法做成能上线、能收钱的全栈应用」——Vibe Business；“Turn ideas into products that sell”。 |
| 用户旅程 | Home 输入（Build / Plan）→ project chat（Mike 分派 → 专家执行 → Activity card → Version card）→ Preview → Publish（`[name].pub.atoms.world` + Security scan）→ 上线后迭代（版本恢复、Visual Editor、增长分析）。 |
| AI 团队 | 8 个角色：Mike（Lead）、Iris（调研）、Emma（产品）、Bob（架构）、Alex（工程）、Sarah（SEO）、Adrian（Ads）、David（数据分析）；机制：Team Mode、Deep Research、Race Mode、Specialized sub-agents、`plan → delegate → implement → validate`。 |
| 可靠性机制 | Human-in-the-Loop（计划可审阅 + 待办可编辑审批）；Activity / Version card 过程可见；Issue Report → Resolve；版本 Revert / Restore；AI Code Review；page validation；消息队列 + build task resume；Race Mode（best-of-N + 四类评分，仅 Max）。 |
| Atoms Cloud | 2026-01 发布：OIDC 登录、托管 Postgres（可 branching）、对象存储、Serverless 部署、Stripe 支付；Agent 可建模、生成/演进后端 API、协调预览/生产。 |
| 发布与版本 | 发布 = 公开 URL（Security scan、自定义域名、Live App Version、Pause / Unpublish）；发布面板使用最新项目版本 + Update 步骤；版本恢复不保证回滚生产数据库。 |
| 计费 | 订阅 + credits 双轨：Free 15 daily credits/天（月上限 25）；Basic $20/100、Pro $50/250、Pro70 $70/350、Max $100 起（500 credits 起）；Cloud & AI Balance 独立钱包；Race 仅 Max。 |
| 启示 | 0→1 三阶段「可信主链路 → 平台能力 → 商业化与增长」；v1.0 只做第一阶段：**模型决策 + 确定性执行 + 可观测闭环**。 |

## 01 定位、用户与核心旅程

![Atoms 产品链路与角色](diagrams/07-atoms-journey.svg)

*图：Atoms 从 Home 到上线后增长的链路、8 个角色与 Atoms Cloud。*

- **定位**：面向非技术创业者与小团队的全链路平台，覆盖调研、规划、架构、实现、发布与增长；官网口径 “Build websites & apps with AI, no code needed”。
- **创建**：主页输入框可选 **Build**（直接生成）或 **Plan**（先梳理）；More 菜单含 Team Mode、Deep Research、Race Mode、模板、Theme、Connectors、Automations、附件等；另有 Discover / Projects / Templates。
- **Project chat**：Mike 读需求产出 brief 并 @ 指派专家；每次任务以 **Activity card「Processed N steps」** 展开步骤与工具卡片；结束给变更摘要 + 命名 **Version card**；迭代只说差异；进行中的消息进入队列（可编辑 / 删除 / 调序）；Stop 保留已完成工作；关闭浏览器后任务可在云端继续（build task resume）。
- **预览与发布**：Preview = 当前项目状态；发布 = 公开 URL（6–30 位小写字母 / 数字 / 连字符）→ 检查设置与 Security scan → Publish；编辑默认只停留在 Preview，需 Publish → Update 更新上线版本；Live App Version 用于核对。
- **版本恢复**：Versions → 选择 last known good → Restore this version → Preview 验证 → Publish / Update；**恢复项目版本不保证回滚生产数据库记录**（schema、数据、环境变量、支付等外部副作用可能保留）。【官方】

## 02 AI 团队与编排机制

| 角色 | 职责 | 时间点 |
|---|---|---|
| **Mike** · Team Leader | 读需求 → 出 brief → @ 指派专家；关键节点请用户审批 | 持续 |
| **Iris** · Deep Researcher | Deep Research：找真实需求、细分机会与来源 | 2025-09 |
| **Emma** · 产品经理 | 把想法收敛为规格与范围 | 持续 |
| **Bob** · 架构师 | 系统蓝图、结构与可靠性取舍 | 持续 |
| **Alex** · 工程师 | 写前后端、集成、数据库、登录、支付并部署 | 持续 |
| **Sarah** · SEO | SEO 页面与自然流量 | 2026-01 |
| **Adrian** · Ads Agent | Google Ads：预算、文案、关键词、出价、ROAS 分析 | 2026-03-31 |
| **David** · 数据分析 | 大数据集分析与营销决策依据 | 2026 |

- **Team Mode / Engineer Mode**：按任务需要引入专家（2025-10 起 Engineer Mode 默认）；工作流 `plan → delegate → implement → validate` + Specialized sub-agents。【官方】
- **HITL**：计划可审阅、待办可编辑后审批（2025-11-13）；Ask Human 缺信息时向人提问；Prompt Queue 管理排队消息。【官方】
- **按需调度**：第三方实测一次 SEO 审计只激活 2 个角色——按需上场而非全员。【第三方】
- **可解释**：Activity card（步骤可见）、Version card（版本命名）、per-message Credits usage（2026-07-13 起）。【官方】

## 03 可靠性：Race 与生成后校验

- **Race Mode**（官方博客 2026-01）：并行多支独立 model + agent 团队跑完整工作流，按四类信号评分排序择优——① 结构检查（能否构建 / 依赖一致）② 运行时检查（测试 / 无立即严重错误）③ 启发式（复杂度、重复度、贴合需求）④ 嵌入相似度。内部基准（未独立验证）：难例成功率 0.30 → 0.85，同质量成本最多 −80%；仅 Max 档。
- **生成后确定性校验与修复**（Changelog 可查）：自动终端错误检测（2025-06）、Issue Report → Resolve（错误日志 / 堆栈 / 系统信息一键修复）、AI Code Review（2026-04）、Page validation（2026-06）、版本评分反馈（2026-01）、build task resume + 消息队列（2026-06）。
- 观察：Atoms 的可靠性 = **生成期确定性检查 + 事后修复入口 + 可恢复（build resume / 版本恢复）** 的组合。

## 04 Atoms Cloud、编辑与模型

- **Atoms Cloud**：OIDC 登录；Serverless 托管关系型数据库（存算分离、可缩到 0、branching；Database UI / CSV 导入导出）；对象存储 + CDN；Serverless 预览 / 生产部署；Stripe 支付集成；Development / Production 环境变量；App Status（Pause / Unpublish）；Cloud & AI Balance 独立钱包。Agent 可请求 auth client / database / bucket、生成并演进后端 API。
- **编辑与迭代**：对话迭代 + 消息 Revert；Visual Editor（2026-06 起多选编辑、Select-to-Chat）；版本恢复与 code-change comparison（2026-11）；视觉修改不自动更新已发布站点。
- **模型层**：接入 21+ 模型（GPT / Claude / Gemini / Qwen / DeepSeek 等及图像 / 视频生成模型）；Atoms Router；默认模型可在 Settings 选择。
- **增长与多品类**：Marketing 模块（GA4 Analytics、Performance、Operations、Google Ads）；多品类含 Web & App、Game、Video、Image、3D、Slides、Data analysis、Mobile（Coming Soon）。

## 05 计费概览（2026-12-21）

| 计划 | 月费 | 订阅 credits / 月 | 关键能力 |
|---|---:|---:|---|
| Free | $0 | —（15 daily credits/天，月上限 25） | 基础模型、公开项目、带徽章、2 个 backend 项目 |
| Basic | $20 | 100 | 私有项目、下载、去徽章、可编辑 |
| Pro50 / Pro70 | $50 / $70 | 250 / 350 | 全部模型、不限 backend 用量、自定义域名、credit 结转 |
| Max100 起 | $100（500）→ $8,000（40,000） | 500 起 | Race mode、2× 算力、更强 Agent 记忆 |

- 消耗顺序 daily → subscription → bonus；Cloud & AI Balance 独立用于托管 / 部署；2026-07 起每条消息显示 Credits 用量与余额预警。【官方】

## 06 对 Nucleus v1.0 的启示

| 阶段 | 核心命题 | Atoms 对应 | Nucleus |
|---|---|---|---|
| ① 可信主链路 | 能否稳定、可解释地交付 | HITL、Activity / Version card、Issue → Resolve、page validation、build resume、版本恢复、per-message 用量 | **v1.0（本期）** |
| ② 平台能力 | 规模化与完整度 | Race、Visual Editor、Atoms Cloud、Credits 完整计费、Discover / Remix、账号协作 | v1.x |
| ③ 商业化与增长 | 变现与增长 | 增长 Agent、多模态、移动端、套餐 | v2.0+ |

| 要素 | Atoms 的产品化做法 | Nucleus v1.0 对应 |
|---|---|---|
| **模型决策** | Mike 出 brief 并 @ 指派；Team Mode 按需组队；HITL 计划审批；plan → delegate → implement → validate；默认模型可选 | Mike 分诊（复杂度 → 角色 + 理由）；Emma 计划 + Bob 蓝图；审批门（编辑 / 重规划 / 批准，`review` 默认 + `fast`）；阶段路由（默认单模型）；决策留痕 runs |
| **确定性执行** | Activity / Version card；终端错误检测、Issue → Resolve、AI Code Review、page validation；build resume / 队列；版本恢复；发布 Security scan / Live App Version | 7 状态机 + CAS；9 项契约校验 + 截断检测 + 受控重试 1 次；探测 + 自愈 ≤1 次/版本；护栏（限流 / 配额 / 积分 / 超时取消）；`latest / pinned`；队列 + worker + SSE 续传 |
| **可观测闭环** | per-message Credits、Cloud & AI Balance、版本评分反馈、Analytics、Changelog | runs 埋点（模型、tokens、耗时、TTFT、错误码、成本）→ `/admin` + `/debug` Trace → 10 条 prompts eval → 1 轮调优 |

**直接得出的产品决策**：① 审批门是一等公民（默认 `review`）；② 过程可见 = 步骤卡 + 版本卡 + 自检；③ 生成后确定性检查 + 修复入口是行业标配；④ 错误给中文原因与重试出口；⑤ 版本恢复不涉及数据副作用（当前无服务端共享数据）；⑥ 成本可见（tokens / 耗时 / 账本），完整计费分期；⑦ 范围克制：Race / Visual Editor / Cloud / 增长 Agent 属于平台能力阶段。

**口径与待核实**：Race 的「最多 4 支团队并行 / MCTS 排序」为第三方说法，官方未提及；2026-12 帮助中心称发布面板无版本选择器（始终最新 + Update），Nucleus 的 `latest / pinned` 是产品设计选择，不宣称 Atoms 现行行为；Atoms 未公开内部编排框架、提示词策略、真实可运行率与留存数据。

## 07 主要来源

- 帮助中心（help.atoms.dev/en，2026-12-21）：Welcome to Atoms、Project chat / Working with Agents、Publish your project、Share a project、Plans & credits、Analytics overview、Changelog。
- 官网与定价：`https://atoms.dev/`、`https://atoms.dev/pricing`。
- 官方博客：Introducing Race Mode；Introducing Atoms Cloud。
- 媒体 / 第三方：创始人访谈（TMTPost / Sohu / 163，2026-01）、KrASIA、Pandaily、36Kr；竞品与规模对照见 [Atoms 竞品调研](08-atoms-competitive-research.md)。
