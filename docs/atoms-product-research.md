# Atoms 产品调研

> 目的：为 Nucleus v1.0（可信主链路 · 专业原型版）立项提供对标产品的事实依据。
> 范围：Atoms 产品本身（定位、用户旅程、AI 团队与编排、可靠性机制、Atoms Cloud、发布与版本、计费、增长 Agent、多品类、模型层）。竞品横评与定价对照见 [atoms-competitive-research.md](atoms-competitive-research.md)。
> 调研日期：2026-12-21 ｜ 币种：美元
> 方法：官方帮助中心文章（`help.atoms.dev/en`）、官网与定价页（`atoms.dev`）、官方博客（`atoms.dev/blog`）、Changelog（官方帮助中心 12129614）、公开报道。
> 可信度标注：**【官方】**= 帮助中心/官网/官方博客原文；**【媒体】**= 公开报道/创始人访谈；**【第三方】**= 评测站/聚合站（仅作方向参考，未独立验证）；**【自述】**= 公司口径数字。

---

## 00 一页摘要

| 维度 | 结论 |
|---|---|
| 一句话定位 | **「用自然语言把想法做成能上线、能收钱的全栈应用」**——官网口径 "Build websites & apps with AI, no code needed" / "Turn ideas into products that sell"；官方帮助中心口径 "Turn an idea into something you can use, test, and share"。 |
| 用户旅程（官方术语） | **Home 输入需求（Build / Plan）** → **project chat**（Mike 分派 → 专家执行 → Activity card "Processed N steps" → Version card）→ **Preview** → **Publish**（URL `[name].pub.atoms.world` → Security scan → Publish / Update）→ 上线后迭代（Version restore、Visual Editor、Marketing/SEO/Ads 分析）。 |
| AI 团队 | 8 个角色：**Mike**（Team Leader，分诊/派单/请用户审批）、**Iris**（Deep Researcher）、**Emma**（产品经理）、**Bob**（架构师）、**Alex**（工程师）、**Sarah**（SEO）、**Adrian**（Ads Agent，2026-03-31 上线）、**David**（数据分析）。官方机制：**Team Mode**、**Deep Research**、**Race Mode**、Specialized sub-agents 与 "plan → delegate → implement → validate" 工作流。 |
| 可靠性机制（官方可见的） | **Human-in-the-Loop**（2025-11-13：计划可审阅 + 可编辑待办审批）；**Activity card** 步骤可解释；**Issue Report → Resolve**（错误日志/堆栈/系统信息 → 修复任务）；**Version card / Revert / Restore this version**；**AI Code Review**（2026-04-30）；**page validation**（2026-06-15）；消息队列 + **build task resume**（2026-06-08）；**Race Mode**（best-of-N：并行多支团队 + 四级评分择优，仅 Max 档）。 |
| 托管后端 | **Atoms Cloud**（2026-01 官方博客）：OIDC 登录、托管关系型数据库（Serverless、存算分离、可缩到 0、支持 branching）、对象存储、Serverless 计算与部署、Stripe 支付；Agent 负责建模、生成/演进后端 API、协调预览/生产部署。 |
| 发布与版本 | 发布 = 公开 URL（6–30 位小写字母/数字/连字符）；发布面板带 **Security scan**、**Remove Atoms™ Badge**（按套餐）、**Add your domain**（Pro/Max）；**Publishing uses the latest project version**（发布面板没有版本选择器）；之后更新走 **Update** 步骤；**Live App Version** 可核对；**Pause / Unpublish**；版本恢复**不等于**回滚生产数据库。 |
| 计费 | 订阅 + credits 双轨：Free（15 daily credits / 天，月上限 25）、Basic $20/100、Pro50 $50/250、Pro70 $70/350、Max $100 起（500 credits 起，最高 40,000/月，$8,000）；消耗顺序 **daily → subscription → bonus**；**Cloud & AI Balance 是独立钱包**（托管与部署），订阅 credits 用于 AI Agent 对话；Race Mode 与 2× 算力仅 Max。 |
| 增长与多品类 | 增长 Agent：Sarah（SEO，2026-01 上线）、Adrian（Ads Agent，2026-03-31）、David（数据分析）；Marketing 模块含 Analytics（GA4）/Performance/Operations/Google Ads，Analytics 需 Pro+。多品类：Web & App、Game、Video、Image、3D、Slides（Office Studio）、Data analysis、Mobile（Coming Soon）。 |
| 对 Nucleus v1.0 的启示 | Atoms 的 0→1 是「可信主链路 → 平台能力（Race / Visual Editor / Cloud / 计费 / 社区）→ 商业化与增长」的长路。本期 v1.0 只做**第一阶段**：把主链路做稳，并让 Agent 可交付——**模型决策 + 确定性执行 + 可观测闭环**。Atoms 官方可见的 HITL、Activity/Version card、Issue Report→Resolve、page validation、build resume、Live App Version、per-message Credits usage 等，正是这三个要素在产品层的对应物。 |

---

## 01 公司档案与沿革（摘要）

- **公司**：深度赋智（DeepWisdom），2019 年成立于深圳，创始人兼 CEO 吴承霖（Alex Wu）；开源血统 MetaGPT（SOP 式多智能体框架）。【媒体】
- **沿革**：2025-02 以 MGX 上线；2025-09 大改版（新定价、**Iris the Deep Researcher**、**BON / Race Mode**）；**2026-01 更名 Atoms** 并发布 **Atoms Cloud**（官方博客 2026-01）与 Race Mode 博客；2026 年持续补齐 Visual Editor、数据库管理、移动端、增长 Agent、多模态模型。【官方 Changelog】【官方博客】
- **融资**：2025 年上半年 A + A+ 两轮合计约 2.2 亿元人民币（约 $31M），凯辉基金领投，蚂蚁集团等参与（2026-01 公布）。【媒体】
- **规模**（公司口径，未独立审计）：1M+ 用户、覆盖 100+ 国家（2026-05）；2025-09 约 120 万月访问、日均生成 1 万+ 应用。【自述】
- 竞品规模对照见 [atoms-competitive-research.md](atoms-competitive-research.md)（Lovable、Base44、Replit、Bolt、v0、Emergent）。

---

## 02 定位、人群与品类

- **定位**：Vibe Business（不只生成原型，还负责发布、获客）。官网："Build websites & apps with AI, no code needed"；"Turn ideas into products that sell"。帮助中心："Turn an idea into something you can use, test, and share"。【官方】
- **人群**：Solutions 覆盖工作团队、小企业、创始人、产品经理、设计师、市场、销售、运营、HR 等 9 类角色。【官方】
- **品类**（2026-12 首页）：Web & App（核心）、Game、Video、Image、3D Rendering、Slides（Atoms Office Studio）、Data analysis、Mobile（Coming Soon）、Business Zone 模板、Advertising & Marketing。【官方】

---

## 03 核心用户旅程（官方口径）

### 3.1 创建入口（Home）

- 主页核心是大输入框；发送前可选 **Build**（直接生成）或 **Plan**（先把想法梳理清楚）。【官方：Explore the homepage】
- **More (+)** 菜单：**Team Mode**（引入专家分工）、**Deep Research**、**Race Mode**（同一需求比较多种方案）、**Create with templates**、**Theme**、**Connectors**、**Automations**、**Attachments**、**Video**。【官方】
- 另有 **Slides / Games / Video** 快捷入口，**Discover**（示例/社区）、**Projects**（我的项目）、**Templates**（模板）。【官方】

### 3.2 Project chat（构建主界面）

- **Mike（Team Leader）** 读需求 → 产出 "concrete brief" → @ 指派专家（如 "Alex, the Engineer"），交接对用户可见。【官方】
- 每次任务以 **Activity card "Processed N steps"** 展开：读文件、写代码、跑终端命令、生成图片、检查渲染页面等步骤与工具卡片，并配旁白。【官方】
- 结束时给出变更摘要与验证结果，并出现 **Version card**（如 "Version 1: Launch publishing hero"）——每个里程碑版本有名字。【官方】
- **迭代**：追问"只说差异"；任务进行中发送的消息进入**队列**（可编辑、删除、调整顺序），当前任务完成后执行。【官方】
- **中断**：**Stop** 保留已完成工作；补充缺失信息后 Mike 会更新 brief 并从当前状态继续；关闭浏览器后任务**可能在云端继续**，回来查看状态。【官方】
- **回退**：消息上的 **Revert（返回箭头）** 把项目回滚到该消息改动之前的状态；需先确认目标版本并检查可能的删除。【官方】

### 3.3 预览与发布

- **Preview**："the in-editor view of the current project state"；**latest version** = 最新保存的构建；**last working version** = 最近一次确认可用的构建。【官方】
- **Publish**（右上角，与 Share 并列）：Publish 面板 → 地址（`[name].pub.atoms.world`，6–30 位小写字母/数字/连字符）→ 检查设置与 **Security scan** → Publish → "Publishing" → "Your app is live!"；建议发布前自查主流程、按钮/表单/登录、桌面与移动端、无测试数据/密钥泄露。【官方】
- **Share** 面向 Atoms 项目协作访问；发布 URL 面向访客。【官方】
- **发布后更新**：编辑只停留在 Preview；再次 **Publish → Update**（到 "Up to date"），用 **Overview → Live App & Domains → Live App Version** 核对，必要时用隐私窗口验证。【官方】
- **发布使用的版本**："Publishing uses the latest project version; there is no version selector in the Publish panel."【官方帮助中心 2026-12】
  - 注：Atoms 在 2026-11-17 Changelog 提到 "Publishing clarity with live URL review and Update step"；外界资料里曾出现「始终最新 / 固定版本」的表述，但与 2026-12 帮助中心原文不一致，**以帮助中心为准**（记录为待核实项）。
- **自定义域名**：首次发布后出现 **Add your domain**；Pro/Max 套餐含自定义域名。【官方】
- **徽章**：Publish 面板 Settings → **Remove Atoms™ Badge**（取决于套餐；Basic 及以上）。【官方】
- **暂停 / 下线**：**App Status**（仅 Atoms Cloud 项目）→ Paused（访客不可访问，**计费继续**）/ Live；Unpublish 下线并释放 Cloud 服务器资源。【官方】
- **环境与密钥**：环境变量区分 **Development vs Production**，最后发布后修改需重新发布。【官方】

### 3.4 版本恢复（Restore）

- Versions → 选择 last known good version → **Restore this version** → 在 Preview 验证 → Publish / Update。【官方】
- **重要边界**：恢复项目版本**不保证回滚生产数据库记录**（schema、记录、环境变量、支付、邮件等外部副作用可能保留）。【官方】
- 发布/恢复前：在 **Atoms Cloud → Database** 检查环境、审阅数据/schema 变更并备份；涉及数据库时有 **Migrate existing data** 选项。【官方】

---

## 04 AI 团队与角色化编排

### 4.1 八个角色

| 角色 | 职责（官方/公开口径） | 相关时间点 |
|---|---|---|
| **Mike** · Team Leader | 读需求 → 出 brief → @ 指派专家；关键节点请用户审批；"不跑飞、不失控" | 持续 |
| **Iris** · Deep Researcher | Deep Research：找真实需求、细分机会与来源 | 2025-09-08 上线 |
| **Emma** · 产品经理 | 把想法收敛为规格与范围 | 持续 |
| **Bob** · 架构师 | 系统蓝图、结构与可靠性取舍 | 持续 |
| **Alex** · 工程师 | 写前后端、集成、数据库、登录、支付并部署；"Alex, the Engineer" | 持续（2025-11 已能生成图片） |
| **Sarah** · SEO | SEO 页面与自然流量 | 2026-01（Changelog：SEO Specialist Sarah） |
| **Adrian** · Ads Agent | Google Ads：预算、文案、关键词、出价、全漏斗分析（CTR/CVR/ROAS） | 2026-03-31 上线 |
| **David** · 数据分析师 | 大数据集分析与营销决策依据 | 2026 年 |

> 官方帮助中心对 "Working with Agents" 仅给出角色协作概念；具体角色名主要出现在官网、Changelog 与官方博客。【官方 + 媒体】

### 4.2 编排机制（可被产品感知的部分）

- **Team Mode**：需要多类任务时引入专家；**Engineer Mode**（2025-10 起为默认模式）；**【官方术语】**
- **工作流**："plan → delegate → implement → validate"，配合 **Specialized sub-agents**（2026-04-20 Changelog）；子代理协作、命令失败指标与日志、CI 数据库迁移。【官方】
- **Human-in-the-Loop（2025-11-13）**：计划可审阅、待办可编辑后审批（editable to-do approval）；**Ask Human** 让 Agent 在缺信息时向人提问；**Prompt Queue** 管理排队消息。【官方 Changelog】
- **按需调度**：外界实测（HackerNoon）：一次 SEO 审计只激活了 2 个角色——按需上场而非全员。【第三方】
- **可解释的步骤**：Activity card（"Processed N steps"）与版本命名（Version card）；**per-message Credits usage**（2026-07-13 起每条消息显示额度消耗）。【官方】

---

## 05 生成引擎与可靠性机制

### 5.1 Race Mode（官方博客 2026-01）

- **定义**：best-of-N 执行层——并行运行多支独立的 model+agent 团队跑完整 Agent 工作流，然后评分/排序，在聚焦 UI 中呈现最佳候选供用户选择。【官方博客】
- **四类评分信号**：
  1. **Structural checks**：项目能否构建、依赖是否一致；
  2. **Runtime checks**：基础测试是否通过、应用运行是否无立即的严重错误；
  3. **Heuristic metrics**：复杂度、重复度、对需求描述的贴合度；
  4. **Embedding-based similarity**：需求行为与生成代码路径之间的相似度。
- **基准数据**（内部 RealDevWorld 套件，官方，未独立验证）：难例子集有效成功率 **0.30 → 0.85**；成本-质量前沿上**最多降低 80% 成本**。
- **约束**：仅 **Max** 档包含 Race Mode（"Max also includes Race mode and twice the compute resources of Pro"）；官方帮助/定价页将 Race mode 列为 Max 专属。【官方】
- **第三方口径差异**（待核实）：有第三方称「最多 4 支完整 Agent 团队并行」；有测评称排序用到 MCTS（官方博客未提及）。**本报告以官方博客的四类评分为准**。【第三方】

### 5.2 生成后的确定性校验与自愈（官方 Changelog 可查）

| 能力 | 时间 | 说明 |
|---|---|---|
| 自动终端错误检测 | 2025-06-18 | automatic terminal-error detection |
| Issue Report → Resolve | 帮助中心 | 左下角提示含 error logs / stack traces / system information → Resolve（点一次后等待；避免重复点击产生重复修复任务）；修复后预览自动刷新 |
| AI Code Review | 2026-04-30 | 生成后代码评审 |
| Page validation | 2026-06-15 | 页面校验 |
| Build task resume | 2026-06-08 | 浏览器关闭后任务可在云端继续，回来可恢复 |
| 消息队列 | 2026-06-08 | 进行中发送的消息排队、可编辑/删除/调序 |
| 版本评分反馈 | 2026-01 | version rating feedback |

> 观察：Atoms 的可靠性是「**生成的确定性检查（terminal-error 检测、AI Code Review、page validation）+ 事后修复入口（Issue Report → Resolve）+ 可恢复（build resume、版本回滚）**」的组合。

### 5.3 模型层

- 接入 21+ 模型：GPT（6.2 / 6.3 Astra 等）、Claude（Fable 5.2 等）、Gemini（4 Carbon / Neon 等）、Qwen（Qwen4 Max 等）、DeepSeek、智谱、MiniMax、Kimi、Nano Banana 3（图像）、HappyWan / Seedance（视频）、Seed Audio 1.5 等。【官方首页 + Changelog 2026-12】
- **Atoms Router**（模型接入与路由）；**Power modes and model availability**（帮助中心文章）；默认模型可在 Settings → Preferences → Default Model 选择（2026-12-02 起）。【官方】
- 官方博客把成本优势部分归因于开源模型（DeepSeek、Qwen 等）的组合。【官方博客】

---

## 06 Atoms Cloud（托管后端）

官方博客《Introducing Atoms Cloud: The Agentic Backend Platform for AI-Generated Apps》（2026-01）：

- **Atoms Infra**：
  - **认证**：封装为 **OIDC client** 的标准登录/注册与令牌会话（OIDC 基于 OAuth 2.0）；
  - **托管关系型数据库**：Serverless、计算存储分离、可缩到 0、支持 **branching**；产品内提供 Database 管理（PostgreSQL 表浏览/编辑、CSV 导入导出，2026-05-18）；
  - **对象存储**：持久化、面向公网（媒体/上传）+ CDN；
  - **Serverless 计算与部署**：每次 Agent 周期后自动部署预览环境，手动晋升生产；
  - **Stripe 支付集成**：Connect Stripe 流程、支付 API 端点、测试模式（Stripe 测试卡）。
- **Atoms Agents' Backend Capability**：多智能体可请求资源（auth client、database、bucket）、提出数据模型、生成/演进后端 API、协调预览/生产部署。
- **产品化细节**：Atoms Cloud 侧边栏（2026-03-16）；**Cloud & AI Balance** 独立钱包与自动充值（2026-02 / 2026-05-06）；**Development vs Production** 环境变量；App Status（Pause/Unpublish）；Free 套餐 2 个 Atoms backend 项目，Pro/Max 不限量；数据迁移选项 **Migrate existing data**。【官方】

---

## 07 编辑与迭代

- **对话迭代**：project chat 中只说差异；排队消息；**Revert** 回滚到消息前状态。【官方】
- **Visual Editor**：2026-06-01 多选编辑、更快启动、新入口与工具栏；**Design-to-Visual-Editor** 流程；**Select-to-Chat**（选中即对话）；保存视觉修改**不会自动更新已发布站点**，需 Publish → Update。【官方 Changelog + 帮助中心】
- **版本**：Version restore 与预览版本切换（2026-01/02）；2026-11-17 增加 **code-change comparison**（发布前代码变更对比）与 Live URL 复核、Update 步骤。【官方 Changelog】

---

## 08 计费与额度（官方帮助中心 + 定价页，2026-12-21）

| 计划 | 月费 | 订阅 credits / 月 | 磁盘 | 工作区 | 编辑协作者 | 关键能力 |
|---|---:|---:|---:|---:|---:|---|
| Free | $0 | —（仅 daily credits） | 2 GB | 1 | 0 | 基础模型；公开项目；带徽章；2 个 Atoms backend 项目 |
| Basic | $20 | 100 | 10 GB | 2 | 3 | 私有项目、下载、去徽章、可编辑 |
| Pro50 / Pro70 | $50 / $70 | 250 / 350 | 10 GB | 5 | 5 | 全部模型、**不限 Atoms backend 用量**、**自定义域名**、credit 结转、优先支持 |
| Max100 起 | $100（500 credits）→ $8,000（40,000） | 500 起 | 100 GB | 20 | 15 | **Race mode**、2× 算力、更强 Agent 记忆、内置 Agent Harness、无限算力、早期功能 |

- **Daily credits**：所有套餐都有 **15 daily credits / 天，月上限 25**；消耗顺序 **daily → subscription → bonus**。【官方】
- **年付**：标准年付 Basic 省 45%、Pro 省 18%（按官网口径）。【官方】
- **Cloud & AI Balance**：独立钱包，用于托管与部署等云与 AI 服务；订阅 credits 用于 AI Agent 对话；发布/更新需要 Cloud 余额与存储空间。【官方】
- **消费示例**（官网）：全栈构建 **$0.042/build 起**、图像 $0.01/张起、任务 $0.017 起；官网展示案例：网站 **9–13 credits**、游戏 7–13、幻灯片 9–15；视频按秒（不同模型 0.27–1.3 credits/秒）。【官方】
- **透明度建设**：2026-07-13 起 **per-message Credits usage**；Settings 可查 Cloud & AI 余额；提前余额预警（2026-07-13）。【官方】

---

## 09 增长与运营 Agent

- **Sarah（SEO）**：SEO 页面生成与优化（2026-01）；AI SEO 翻译（2026-04-30）。【官方 Changelog】
- **Adrian（Ads Agent）**：2026-03-31 上线——自动预算管理、AI 广告文案与关键词、出价策略、全漏斗分析（CTR/CVR/ROAS）、受众洞察、多语言文案。【官方 Changelog】
- **David（数据分析）**：数据与营销分析。【官方/媒体】
- **Marketing 模块**（帮助中心 Analytics 文章）：Analytics（GA4 数据，Pro+）、Performance、Operations（SEO 下）、Google Ads（Ads 下）；6 个报表块；**AI Fix** 可让 Agent 补追踪代码；不适用于移动应用项目。【官方】

---

## 10 多品类与模型生态（2026-12 首页）

- Web & App、Game（GPT 6.3 Astra："Playable 3D games from a single prompt"）、Video（HappyWan 45s 带声、Atoms Video、Seedance）、Image（Nano Banana 3 局部编辑）、3D Rendering、Slides / Atoms Office Studio、Data analysis（地图、图表、看板）、Mobile（Coming Soon）、Business Zone。...

---

## 11 关键数据与规模信号（分级）

| 数据 | 数值 | 来源/可信度 |
|---|---|---|
| 注册用户 / 国家 | 1M+ / 100+（2026-05） | 公司口径【自述】 |
| 月访问 / 日均生成应用 | ~120 万 / 1 万+（2025-09） | 公司口径【自述】 |
| 融资 | A + A+ 约 ¥2.2 亿（约 $31M） | 媒体【媒体】 |
| Race Mode 难例成功率 | 0.30 → 0.85（RealDevWorld 内部基准） | 官方博客，未独立验证【官方】 |
| 成本优化 | 同质量成本最多 -80% | 官方博客，未独立验证【官方】 |
| 竞品 ARR 对照 | Lovable ~$600M、Base44 ~$250M、Emergent ~$120M；Replit $9B 估值 | 公开报道【媒体】 |

---

## 12 对 Nucleus v1.0 的启示（核心）

### 12.1 0→1 的三阶段与本期位置

| 阶段 | 核心命题 | Atoms 对应能力 | Nucleus 版本 |
|---|---|---|---|
| ① **可信主链路** | **能不能稳定、可解释地交付** | HITL 审批、Activity/Version card、Issue→Resolve、page validation、build resume、版本恢复、Live App Version、per-message 用量 | **v1.0（本期）** |
| ② 平台能力 | 像 Atoms 一样完整 | Race Mode、Visual Editor、Atoms Cloud、Credits 计费、Discover/Remix、账号与协作、自定义域名 | v1.x |
| ③ 商业化与增长 | 能不能规模化交付与变现 | 增长 Agent（Sarah / Adrian / David）、多模态品类、移动端、套餐 | v2.0+ |

### 12.2 可交付的 Agent = 模型决策 + 确定性执行 + 可观测闭环（Atoms 对照）

| 要素 | Atoms 的产品化做法（官方可见） | Nucleus v1.0 对应设计 |
|---|---|---|
| **模型决策** | Mike 出 brief 并 @ 指派专家；Team Mode 按需组队；Human-in-the-Loop：计划可审阅 + 待办可编辑后审批；Ask Human 缺信息时提问；plan → delegate → implement → validate；默认模型可选 / Atoms Router | Mike 分诊（复杂度 → 激活角色 + 理由）；Emma 规格 + Bob 架构蓝图；**计划审批门**（编辑 / 重新规划 / 批准，review 默认 + fast 捷径）；阶段模型路由（triage·plan → fast、build·edit·heal → coder）；决策留痕进 runs |
| **确定性执行** | Activity card 步骤可见；Version card 命名；自动终端错误检测；Issue Report → Resolve（日志/堆栈）；AI Code Review；page validation；build task resume + 消息队列；版本 Revert / Restore；发布 Security scan；Live App Version 核对；Development vs Production 环境 | 状态机（planning → awaiting_approval → building → verifying → ready / error，出口收敛）；**产物契约校验**（完整文档/内联资源/交互控件/无占位/体积/截断 + 受控重试 1 次）；**运行时探测 + 自愈**（隐藏 iframe + bridge → Healer → 复验，每版本 ≤1 次熔断）；护栏（限流 / 每日配额 / 超时取消 / 中文错误）；**发布模式 latest / pinned**（预览=草稿，发布=生产） |
| **可观测闭环** | per-message Credits usage；Cloud & AI Balance；version rating feedback；Analytics（GA4）；Issue Report 日志；Changelog 持续披露 | **runs 埋点**（每次 LLM 调用 + 校验/探测/重试：模型、tokens、耗时、TTFT、错误码、成本估算）；`/admin` 运行台（成功率、P50/P95、TTFT、失败 Top）；**评测 harness**（10 prompts：可运行率/自愈率/时延/成本）；**数据反哺**（≥1 轮 before/after 调优） |

### 12.3 对 v1.0 的具体产品决策（由调研直接得出）

1. **审批门（HITL）是 Atoms 主链路的一等公民，不是可选项** → v1.0 默认 `review` 模式停在计划，保留 `fast` 照顾效率路径。
2. **过程可见 = 步骤卡 + 版本卡 + 结果自检** → v1.0 扩展 SSE 事件（`triage / plan_draft / plan_approved / verify / heal`），工作台显示「自检通过 / 已自动修复」。
3. **「生成后检查 + 修复入口」是行业可靠性标配**（terminal 检测、Code Review、page validation、Issue→Resolve）→ v1.0 把确定性校验与运行时探测放在「确定性执行层」，不指望模型自觉。
4. **错误要能被用户一键处理**（Resolve 语义）→ v1.0 的失败提示给中文原因 + 重试入口；探测超时等降级为 warning 不阻塞。
5. **版本恢复不覆盖生产数据库副作用** → v1.0 当前只有单文件 HTML（无服务端数据），pinned 发布模式切换与回滚不涉及数据副作用；未来引入 Cloud 数据时需保留同样的边界说明。
6. **计费要透明**（per-message 用量、独立钱包、余额预警）→ v1.0 先做成本可见（每版本/每 run 的 tokens、耗时、成本估算），完整 credits 账本放 v1.x。
7. **范围克制**：Race Mode（Max 档）、Visual Editor、Atoms Cloud、增长 Agent 都是「平台能力 / 商业化」阶段的事；v1.0 只做让主链路可信的三要素。

### 12.4 第三方口径与待核实项

- 「Race Mode 最多 4 支团队并行」「MCTS 排序」为第三方说法，官方博客未提及。
- 早期外界资料中的「发布可选始终最新 / 固定版本」与 2026-12 帮助中心原文（发布面板无版本选择器，发布使用最新版本 + Update 步骤）不一致——以帮助中心为准；v1.0 的 `latest / pinned` 属于**产品设计选择**（参考行业通行做法），不宣称 Atoms 现行行为。
- Atoms 未公开：Agent 内部编排框架与提示词策略、各模型用量占比、真实可运行率、留存/LTV、安全审计细节。

---

## 13 来源

**官方帮助中心（help.atoms.dev/en，2026-12-21 抓取）**
- Welcome to Atoms：`/en/articles/12129543-welcome-to-atoms`
- Project chat / Working with Agents：`/en/articles/12129550-project-chat`
- Share a project：`/en/articles/12129574-share-a-project`
- Publish your project：`/en/articles/12129577-publish-your-project`
- Integrations / Connectors：`/en/articles/12129568-integrations`
- Plans & credits：`/en/articles/12129587-plans-and-credits`
- Analytics overview：`/en/articles/12129580-analytics-overview`
- Changelog：`/en/articles/12129614-changelog`
- Explore the homepage / Academy：`/en/articles/12129620-explore-the-homepage`
- Build and preview troubleshooting：`/en/articles/12129598-build-and-preview-troubleshooting`

**官网**
- 首页与定价页：`https://atoms.dev/`、`https://atoms.dev/pricing`

**官方博客**
- Introducing Race Mode: Reliable AI Development at Better Cost：`https://atoms.dev/blog/introduce-race-mode`
- Introducing Atoms Cloud: The Agentic Backend Platform for AI-Generated Apps：`https://atoms.dev/blog/introduce-atoms-cloud`

**媒体 / 第三方（仅作方向参考）**
- 创始人访谈（TMTPost / Sohu / 163，2026-01）
- KrASIA《From MetaGPT to Atoms》、Pandaily、36Kr 等报道
- 竞品对比与定价对照：见 [atoms-competitive-research.md](atoms-competitive-research.md) §06
