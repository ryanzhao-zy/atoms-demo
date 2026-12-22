# Atoms 竞品调研

> 上一篇：[07 Atoms 产品调研](07-atoms-product-research.md) · [文档索引](README.md)

> 数据截至 2026-12-21，币种美元、月付口径。范围：Atoms（DeepWisdom）+ 6 个直接竞品（Lovable、Base44、Replit、Bolt、v0、Emergent）。Atoms 产品本身拆解见 [Atoms 产品调研](07-atoms-product-research.md)；本文关注竞争格局、定价与对 Nucleus 的启示。

## 00 执行摘要

- **定位**：Atoms 提供的是「一个人也能拥有技术团队和增长团队」的体验——调研（Iris）→ 规划（Emma）→ 架构（Bob）→ 全栈实现（Alex）→ 上线（发布 / 域名 / 支付）→ 增长（Sarah / Adrian / David）。
- **位次**：规模上仍是挑战者——Lovable 约 $600M ARR / $13.3B 估值（2026-09）；Replit $9B 估值；Wix 旗下 Base44 ARR 逼近 $250M；Emergent 约 $120M ARR。本报告检索范围内未见 Atoms 2026 年 ARR 披露（可查为 MGX 时期首月 $1M ARR、50 万注册，自述）。
- **差异**：主要体现在三点——① 8 人 AI 团队的角色化编排 + 人类审批门；② Race Mode（最多 4 支团队并行 + 四类评分，官方内部基准难例成功率 0.30 → 0.85、成本最多 −80%）；③ Atoms Cloud（OIDC / 托管 Postgres / 对象存储 / Stripe / Serverless）。
- **短板**：生成慢、Race 仅 Max 且更烧 credits；计费单位复杂；复杂项目仍需人工兜底；生态与第三方评测少于 Lovable / Replit；官方数字多来自内部基准或自述。
- **核心判断**：Atoms 卖「拥有一支团队的确定性」；Nucleus 关注的是「能把 Agent 流水线做成用户敢用、看得懂、坏了能恢复的产品」。

## 01 竞争格局

- **竞争分层**：规模领跑者 Lovable（UI 质感 + 规模）、Replit（Agent + IDE + 托管）、Base44（Wix 渠道 + 一体化后端）、Bolt（浏览器内 WebContainer）、v0（Vercel 的 React / Next.js 生成）；同构挑战者 Atoms、Emergent、Same.new、Rocket.new、Zite、Manus；相邻替代为传统 no-code（Bubble / Softr / Glide / Airtable / Retool）与专业代码工具（Cursor / Claude Code / Codex）。
- **贴身对手**：Base44（同样卖一体化后端）与 Emergent（同样面向小企业）；v0 偏 React 开发者，不构成直接竞争。
- **ARR 对照**：Lovable ≈ $600M（2026-09 公开披露）；Replit ≈ $500M（2026-04 第三方估算）；Base44 ≈ $250M（Wix 2026 Q3 财报）；Emergent ≈ $120M（公司披露 2026-07）；Atoms 未披露。

| 维度 | Atoms | Lovable | Base44 | Replit | Bolt | v0 | Emergent |
|---|---|---|---|---|---|---|---|
| 主定位 | 多智能体全链路：想法→上线→增长 | 非技术创始人的全栈应用生成 | Wix 一体化托管应用生成 | Agent + 浏览器 IDE + 托管 | 浏览器内 WebContainer | Vercel React/Next.js 生成 | 小企业 AI 应用与业务自动化 |
| 生成物 | 全栈 Web + 移动端 | React + TS + Tailwind | 全栈 Web + 平台后端 | 多语言全栈 | JS/TS 全栈 | Next.js + shadcn/ui | 全栈 Web / 移动 |
| 后端与托管 | Atoms Cloud 全套 | Lovable Cloud / Supabase | 内置数据库 / 鉴权 / 存储 / 邮件 | Deployments + DB + Auth | 内置托管与 DB | Vercel | 托管后端 |
| 迭代 | 对话 + Visual Editor + 版本恢复 + 代码对比 | 对话 + Plan Mode + 设计系统 | 对话 + 可视化编辑 + 代码编辑 | Agent + IDE + Design Mode | 对话 + 代码 / 终端 | 对话 + Design Mode + GitHub | 对话 + fork |
| 增长 Agent | SEO / Ads / 分析 | — | 内置分析 / 营销 | — | — | — | 转向业务自动化 |
| Agent 形态 | 8 角色 + 审批门 + Race | 单 Agent | 单 Agent | Agent + 自主运行 | 单 Agent | Agent | Agent |
| 计费 | credits + Cloud 独立钱包 | credits + Cloud 另计 | 消息 credits + 集成 credits | effort / 用量 | tokens | token + 月度 credits | credits |
| 入门付费档 | $20 / 100 credits | $25 / 100 credits | 年付 $16/月（月付约 $20） | $20 Core | $25 / 1,000 万 tokens | $30 / 用户 | $20 / 100 credits |
| 免费档 | 15 credits/天（月上限 25） | 5 build credits/天 + 20 Cloud/月 | 25 消息 + 100 集成 credits，最多 5 应用 | 有免费档 | 30 万 tokens/天 | 7 条消息/天 + $5 | 10 credits/月 |
| 导出 / 锁定 | zip + GitHub（Pro/Max），运行时在 Cloud，锁定中等 | GitHub / 自带 Supabase，锁定较低 | GitHub（Builder 起），锁定较高 | GitHub + 下载，中高 | GitHub，锁定低 | GitHub + Vercel，锁定低 | GitHub（Standard 起），中等 |

> 整理自各平台官网与定价页（2026-12-21）；「—」表示公开页面未见；锁定程度为定性判断。credits 与 tokens 不可跨平台直接换算（Atoms 约 $0.20/credit 为第三方折算口径）。

## 02 优势、短板与风险

- **优势**：覆盖上线后增长环节（把 SEO / Ads / 分析做成 Agent）；角色化编排 + 人类审批门；Race Mode 在可靠性与成本之间的取舍；Atoms Cloud 回答「原型之后怎么办」；入门价同带位 + 21 模型中立。
- **短板**：产品年轻（2026-01 更名）；慢与贵（完整团队 + Race 只给 Max）；多套计费单位复杂；复杂项目质量波动（第三方口径，待核实）；口碑两极、官方数字多为内部基准。
- **风险**：vibe-coded 应用的数据权限是行业性风险；Lovable / Base44 / Replit 的资本与分发战；专业代码工具夹击高价值用户；多品类扩张（视频 / 图像 / 3D）稀释「应用生成」心智。
- **产品重点**：把复杂的 AI Agent 编排转化成用户能直接理解和使用的体验，同时提供稳定、可复用、可规模化的基础设施——对应四个词：**可靠性、成本、体验、平台化**。

## 03 对 Nucleus 的启示

| Atoms 能力 | Nucleus v1.0 现状 | 对应做法与取舍 |
|---|---|---|
| 8 人团队 + 审批门 | 6 角色（Mike / Emma / Bob / Alex / Editor / Healer）+ 可编辑计划卡 + `review / fast` | 把多 Agent 编排翻译成用户看得懂的状态机与可见步骤 |
| Race Mode（事前择优） | 生成后 9 项契约校验 + 2.5s 运行时探测 + ≤1 次自愈熔断 | 同一命题的两种解法：事前择优 vs 事后确定性兜底 + 成本熔断 |
| Atoms Cloud | 单文件 HTML + `localStorage` + `/p/[slug]`；第二 origin iframe 沙箱 | 明确「不做什么」：换取可运行率、可快照回滚与可离线演示；Cloud Lite 留后续 |
| 发布 / 域名 / 固定版本 | `latest / pinned` + 10 位不可猜 slug + 分享卡 | 预览 = 草稿环境，发布 = 生产环境；语义清晰 |
| 版本恢复 | 版本全量快照 + 预览 + 行级 diff + 非破坏性回滚 | 快照而非 diff 的取舍：回滚 / 预览 / 熔断判断退化为一次查询 |
| 用量与 credits | 每版本 tokens / 耗时 + 积分钱包 / 账本 / hold→settle/refund + Mock 充值（Phase 1） | 回应「credit 不透明」：成本与计费做成一等公民；真实支付留 Phase 2 |
| Visual Editor | 未做（对话迭代 + 版本 diff） | 预览注入 inspector → selector → 定向修改；比整页重写省 token |
| 可规模化基础设施 | Store 双驱动同一契约测试、队列 + worker + SSE 续传、DB 限流、显式迁移、健康探针、runs → `/admin` + `/debug` + eval | 对齐「可靠、可复用、可规模化」，不停留在口号 |

**四条设计主线**：① **编排产品化**——SSE 事件流把分诊、计划审批、构建、自检、自愈变成可见界面状态；② **可靠性工程**——有界自愈、状态出口收敛、截断检测、服务端权威探测；③ **可规模化**——双驱动契约测试、持久化队列与事件回放、显式迁移、可观测闭环；④ **商业化边界**——在 `runs.cost_est` 与配额之上补齐积分账本，并明确 Mock 支付边界。

## 04 方法、口径与来源

- 抓取时间 2026-12-21；价格均为当月官网月付口径（美元）。可信度分级：官方 / 媒体 / 自述 / 待核实。
- 主要来源：Atoms 官网与定价页、官方帮助中心与 Changelog、Race Mode 与 Atoms Cloud 官方博客；Lovable / Base44 / Replit / Bolt / v0 / Emergent 官网与定价页；TechCrunch、Wix 财报电话会、Sacra、Times of India / Inc42、TMTPost / KrASIA 等公开报道。
