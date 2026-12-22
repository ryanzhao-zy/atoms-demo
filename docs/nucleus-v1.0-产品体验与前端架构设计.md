# Nucleus v1.0 · 产品体验与前端架构设计（草案 v1）

> 配套 [nucleus-v1.0-立项文档.md](nucleus-v1.0-立项文档.md)：立项文档把「产品体验」「前端架构」两维标为「本期补充，本稿先略」。本文是这两维的**第一版完整草案**；先不动原稿，评审通过后再按 [§13](#13-与立项文档的合并建议) 合并。
>
> 交互参考：`D:\Workspace\web\snapmaker-lab-web` 的 `apps/lab-web/src/components/ai3d/agent-v2/*`（AgentChat / composer / bubble / actionCards / StepsPanel / modelStage / generationIntro 粒子方案 / AgentDebugPanel）与 `packages/ui/src/components/particles/stardust-field.tsx`；文件级对照见 [附录 A](#附录-a参考工程坐标snapmaker-lab-web)。
>
> **状态图例**：〔现有〕仓库已实现 · 〔本期目标〕P0 体验改版 / 新增（评审通过后进入本轮）· 〔后续〕P1 / P2。行内凡未标注档位、但写进 §9 P0 的，均为「本期目标」。

| 项 | 内容 |
|---|---|
| 版本 | v1.0「Golden Path」补充专节 · 产品体验 × 前端架构 · **草案 v1（待评审）** |
| 日期 | 2026-12-22 |
| 负责人 | 赵阳（产品 · 全栈 · 架构 · 交付）· AI 结对：Claude Code |
| 范围 | 仅前端体验与前端架构：不新增 Agent、不改 SSE / 工具 / 存储契约（ADR-002 冻结）；后端仅配合取消信号等既有语义 |
| 关联 | [立项文档](nucleus-v1.0-立项文档.md) · [agent-architecture.md](agent-architecture.md) · [ADR-001](adr/ADR-001-agent-design-pattern.md) · [ADR-002](adr/ADR-002-agent-progressive-delivery-contracts.md) · [README](../README.md) |

> **实施状态（2026-12-22）**：**P0 + P1 均已落地**——`src/lib/view/*` 纯函数视图层（25 项单测）+ `src/components/studio|agent|motion/*` 组件 + `globals.css` motion token / reduced-motion。P0：LaunchSequence、StageRail、PlanCard 2.0、BuildSketch、ProbeHud、HealCard、PreviewFrame 揭晓与设备过渡、Composer 三态、VersionFilmstrip、ToastViewport、Starfield、sparkBurst、AgentAvatar / AgentCore。P1：建议条完整版 + 版本对比 / Heal 修复明细（`diff.ts` LCS + `VersionCompareModal`）、消息 hover 操作（复制 / 再编辑 / 重试）、分享卡 + 复制反馈动画、版本胶片 hover 预览浮窗、移动端「协作 / 预览」双视图 + 版本抽屉、View Transitions API 渐进增强、计划卡功能行增删 + 蓝图三栏 mini 图、AbortSignal 全链路取消（含 2.5s 客户端探测等待）。验收：`pnpm typecheck` / `pnpm lint` / `pnpm format:check` / `pnpm test`（**74 项**）/ `pnpm build` 全过；`pnpm e2e` **22 项**全过；截图见 `.screenshots/ux-*.png`、`p1-*.png` 与 `01-home.png` / `02-workspace.png` / `03-healed.png` / `07-workspace-mobile.png`。
>
> **评审决议（2026-12-22）**：Q3 不引动画库、Q4 发布轻量一次性粒子、Q5 原地 LaunchSequence 已定并落地；其余未另行决议项按草案推荐口径实现（E2E 文本契约保持不变、保留默认收起的「查看原始输出」入口等）。

---

## 0. 摘要 · 体验主张与成功标准

**一句话**：Agent 产品的体验不是「把聊天框做好看」，而是**把模型团队的思考、分工、犯错与修复，变成可看、可玩、可预期的界面**——用户等的每一秒都有信息量，每一次状态变化都有仪式感，每一个动效都服务于「可信交付」。

**核心判断**（回应「不酷炫、没趣味性，AI 应用 UX 不过关」）：

| 词 | 不是 | 是 |
|---|---|---|
| 酷炫 | 堆粒子、堆 3D、堆转场 | **过程可视化**：把原本藏在后台的分诊 / 计划 / 构建 / 校验 / 自检 / 自愈摊开成有节奏的舞台；有品牌记忆点（Nucleus Core、星尘、步骤胶囊） |
| 趣味 | 卖萌、音效、彩蛋堆砌 | **Agent 人格 + 微文案 + 可操作的卡片**：每个角色有自己的颜色、语气和工作状态；等待时有话可说；结果可点、可改、可重试 |
| 不过关 | — | 等待是一块空白转圈；把原始 HTML 直接糊在 `<pre>` 里；计划是一屏裸表单；状态变化无过渡；出错只有「失败」 |

**体验三问**（每个状态都必须回答）：
1. **等待时看什么？** —— 阶段胶囊 + 角色微文案 + 真实遥测（不造假进度）。
2. **变化时看到什么？** —— 状态迁移对应一个明确动作：卡片展开 / 折叠 / 翻转 / 揭晓 / 脉冲，且只动 `transform / opacity`。
3. **出错时知道什么？** —— 谁错了、为什么（人话）、下一步点哪里（重试 / 重规划 / 回滚）。

**六条体验原则**

| # | 原则 | 含义 | 反例（不做） |
|---|---|---|---|
| P1 | **过程即产品** | 分诊、审批、构建、校验、探测、自愈都是产品内容，不是后台日志 | 只在顶部放一个 `LoaderCircle` + 秒数 |
| P2 | **等待必须有信息量** | 用真实的阶段、字节、行数、倒计时填充等待 | 假百分比进度条、与真实状态无关的轮播文案 |
| P3 | **Agent 有性格但克制** | 角色化头像 / 颜色 / 一句话状态；文案可爱但专业 | 每个气泡都加 emoji、网感烂梗、夸张音效 |
| P4 | **卡片优先于死文本** | 计划、确认、错误、自愈都做成可操作 / 可展开的结构化卡片 | 把 JSON / HTML 裸文本直接丢给用户 |
| P5 | **可信感来自可恢复** | 失败有原因和出口；刷新能接上；历史版本随时可看可回滚 | 失败后只剩一条红色文字 |
| P6 | **动效有预算、可降级** | 只服务状态变化；首屏最多一个 hero 时刻；`reduced-motion` 与低端机完整退路 | 装饰动画阻塞点击、低端机掉帧、关不掉 |

**体验成功标准（先定验收口径，再谈设计）**

| 标准 | 判定 |
|---|---|
| 5 秒第一印象 | 首页第一屏同时有：品牌氛围（星尘 / 极光 / 流光输入卡）、唯一主 CTA、可点的灵感种子；不像后台管理页 |
| 无「空白等待」 | 从提交到 `ready` 的任意时刻，屏幕上都存在**至少一个真实状态信号**（步骤胶囊 / 构建遥测 / 探测倒计时 / 计时） |
| 无「原始代码直出」 | 默认界面不出现模型流式原文；需要时可在构建卡里展开「查看原始输出」 |
| Agent 可辨识 | 6 个角色各有颜色 / 图标 / 状态微文案；同一屏不出现两个通用 spinner 冒充 Agent |
| 每个状态变化都有动效 | `stage → triage → plan_draft → plan_approved → delta → verify → probe → heal → version → done` 每条都有对应视觉动作（见 §5.3） |
| 可降级、可访问 | `prefers-reduced-motion: reduce` 下所有循环 / 粒子 / 揭晓静止，状态与功能完整；键盘可完成「填想法 → 改计划 → 批准 → 发布」 |
| 性能不回退 | 动效不触发 >50ms 长任务；1440×900 下 FPS ≥ 55；CLS ≤ 0.05；Workspace 额外 JS 增量 ≤ +25KB gzip（P0 不引新运行时依赖） |
| 回归不破坏 | 现有 11 项 E2E、17 项 smoke 全过；新增体验 E2E 全过；截图与 2 分钟录屏归档 |

---

## 1. 现状诊断 ·「低」在哪里

对〔现有〕`HomeClient.tsx`（488 行）、`WorkspaceClient.tsx`（约 1,200 行）、`globals.css` 逐屏走查后的结论：**信息架构是对的（三栏 / 审批门 / 版本时间线都值得保留），缺的是「把过程演出来」的中间层**。

| 触点 | 现状〔现有〕 | 体验问题 | 目标形态 | 档位 |
|---|---|---|---|---|
| 首页生成等待 | 阶段 chip + 分诊文本 + 计划摘要 + **`<pre>` 流式原文** + 计时 | 最长 30–90s 的构建等待里，用户盯着一屏 HTML 源码滚动；像开发者控制台，不像产品 | **LaunchSequence**：阶段轨道 + 队伍卡 + 构建遥测；不展示 raw HTML | P0 |
| 工作台构建流 | `run` 气泡：`LoaderCircle` + `<pre>{run.text}</pre>` | 把最长的等待交给最不美观的形态；没有阶段感 | **BuildSketch** 施工素描 + 遥测 + StageRail 胶囊 | P0 |
| 计划审批卡 | 常驻 4 个输入框（标题 / 简介 / 功能 / 交互）+ 蓝图文本 | 一上来就是表单，信息层级平；缺少「这是 Emma 的方案」的仪式感 | **PlanCard 2.0**：阅读态 → 编辑态 → 批准收据；渐进披露 | P0 |
| Agent 身份 | 只有小字 `Emma · 产品方案`，加载全是通用 `LoaderCircle` | 多 Agent「团队感」为零；五个角色长得一样 | **AgentAvatar + Nucleus Core**：角色色 / 图标 / 思考态签名动效 / 微文案 | P0 |
| 运行时自检 / 自愈 | 隐藏 iframe 探测 + 预览区顶部小胶囊「运行时自检」+ 一次性 notice | 这是 v1.0 最核心的「可信交付」卖点，却是最不可见的 | **ProbeHud 雷达 + HealCard 修复叙事**（错误 → 已修复） | P0 |
| 预览更新 | 顶部版本号瞬时替换 iframe；无过渡 | 新版本「出现」没有揭晓感；历史 / 当前切换不直观 | **PreviewFrame 揭晓层** + 版本徽标翻转；回滚只做轻过渡 | P0 |
| 版本时间线 | 左侧卡片列表：图标 / 摘要 / 时间 / 时长 | 可用但平；heal 版本与 edit 版本缺少故事区分 | **VersionFilmstrip**：类型色轨 / 当前光环 / 插入动效 / 自愈标记 | P0 轻改 |
| 首页第一眼 | 渐变 hero + dots + 输入卡 + 纯文字示例 chip | 已有底子，但缺少「活的」氛围与趣味钩子 | **星尘层 + 输入卡 focus 流光描边 + 灵感种子卡** | P0 / P1 |
| 反馈 | 行内 error bar、单条 notice、复制按钮 | 没有全局 toast；成功 / 失败反馈不一致 | **Toast 系统** + 上下文相关的建议条 | P0 基础 / P1 完整 |
| 文案 | 工具化（「处理中…」「暂无版本」「生成失败，请重试」） | 没有人味，也不告诉用户下一步 | 文案规范（§3.4）+ 错误码 → 人话映射 | P0 |
| 移动端 | 上下 48% / 52% 堆叠，侧栏隐藏 | 对话与预览都局促；没有阶段感知 | 顶部胶囊 + 「协作 / 预览」双视图切换〔后续〕 | P1 |
| 可观测 | `/debug`、`/admin`、`PerfConsole`（`?perf=1`）〔现有〕 | 体验改版缺少性能验收口径 | 把 `PerfConsole` 纳入动效验收门（§6.6） | P0 |

**保留不动的资产**：三栏工作台（时间线 / 对话 / 预览）、审批门 `review / fast`、第二 origin 预览沙箱、发布 popover 的信息结构、`/debug` 与 `PerfConsole`。改版是「给骨架长出表情和肌肉」，不是推倒重来。

---

## 2. 体验叙事与线框

### 2.1 五幕旅程

| 幕 | 时刻 | 用户在做 | 屏幕主视觉 | 情绪目标 |
|---|---|---|---|---|
| ① 灵感 | 首页 | 打字 / 点灵感种子 / 选模式 | 星尘 + 极光 + 流光输入卡 + 灵感种子卡 | 「这里像个有趣的工作室」 |
| ② 组队 | 提交后（原地不跳页） | 看着小队集合 | **LaunchSequence**：Mike → Emma → (Bob) → 计划卡展开 | 「它在认真理解我」 |
| ③ 拍板 | 计划审批 | 读方案、改标题 / 功能、批准或重新规划 | **PlanCard** 阅读 → 编辑 → 批准收据折叠 | 「我是掌控者，不是等结果的」 |
| ④ 施工 | 构建 → 校验 → 自检 →（自愈） | 看着应用被「搭」出来并自检 | **BuildSketch** + **StageRail** + **ProbeHud** + **HealCard** | 「每一步都看得见、靠得住」 |
| ⑤ 揭晓与发布 | 版本就绪 / 发布 | 预览、切手机、改一版、发布 | 预览揭晓 → 版本胶片插入 → 发布瞬间 + Toast | 「完成得漂亮，想分享」 |

### 2.2 首页线框（改版目标）

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  ✦ Nucleus                          我的项目 · 线上运维台 · [Mock 演示模式]  │
│                                                                              │
│        （L0 氛围：2D Canvas 星尘 + 径向极光，reduced-motion 静止单帧）         │
│                                                                              │
│                   把一句话，变成真正能用的网页应用                             │
│             Mike 分诊 · Emma 写方案 · Alex 施工 · Healer 兜底                 │
│                                                                              │
│        ╭─ 想法发射台（focus 时环形流光描边 6.4s + 柔光晕）────────────────╮   │
│        │ 描述你想做的应用，越具体越好…                                      │   │
│        │  [计划确认 | 一步直达]                          ( 生成应用 → )    │   │
│        ╰──────────────────────────────────────────────────────────────────╯   │
│   ✦ 灵感种子（可点填充，保留原按钮名）                                        │
│     [▣ 待办清单]  [▣ 记账本]  [▣ 番茄钟]  [▣ 投票器]  [▣ 个人主页]           │
│                                                                              │
│  ── 提交后原地展开：LaunchSequence（替代原「Active generation panel」）──      │
│                                                                              │
│    ◉ Mike ──── ◉ Emma ──── ◉ Bob? ──── ◇ 计划确认 ──── ◉ Alex ──── ◉ 自检   │
│    ● 当前：Emma 正在把想法写成一页纸…                              0.8s      │
│    ┌ 小队已就位 · Mike ──────────────────────────────────────────────┐      │
│    │ [Emma · 产品规划]  [Alex · 全栈构建]  (+ [Bob · 架构蓝图] 仅复杂)  │      │
│    │ 分诊结论：标准需求，2 个角色足够；跳过 Bob（单页应用无需独立蓝图）  │      │
│    └──────────────────────────────────────────────────────────────────┘      │
│    ┃ 计划卡从轨道「展开」（review：停在可确认态后进入工作台）                  │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 2.3 工作台线框（改版目标）

```
┌ ← 首页 │ ✦ 极简待办清单 │ [v2 · ● 已保存] [2 个版本] │ 计划确认 · [Mock] ──────┐
├──────────────┬──────────────────────────────┬─────────────────────────────────┤
│ 版本胶片      │ 协作对话（Agent 卡片流）       │ 预览舞台                         │
│              │                              │   ┌─ StageRail 胶囊 3/6 ─────┐   │
│ ▌v2 迭代修改  │  ┌ Emma · 产品方案 v1 [已批准]┐│   │ ◉ 构建中 · Alex      ▾  │   │
│ ▌ 当前        │  │ 极简待办清单 · 已按你确认…  ││   └────────────────────────┘   │
│              │  └───────────────────────────┘│  [桌面|手机] 刷新 源码 ↗ 发布    │
│ ▌v1 初始生成  │  ┌ Alex · 正在搭建 ──────────┐│      ╭── 浏览器框 ──────────╮   │
│               │  │ BuildSketch：骨架块逐块点亮 ││      │  生成的应用（iframe）  │   │
│               │  │ 已写入 436 行 · 18.2 KB    ││      │  ┌ ProbeHud 雷达 ─┐   │   │
│               │  │ ▸ 查看原始输出（默认收起）  ││      │  │ 真实环境试跑 2.5s│   │   │
│               │  └───────────────────────────┘│      │  └─────────────────┘   │   │
│               │  ┌ Healer · 修复卡（条件）───┐│      ╰───────────────────────╯   │
│               │  │ 发现 1 个运行时错误 → 已修复││        ▲ 新版本揭晓遮罩 420ms    │
│               │  └───────────────────────────┘│                                  │
│               │  ✦ 建议：换成暗色主题 · 加搜索框│                                  │
│               │  ┌ Composer（浮动卡片）───────┐│                                  │
│               │  │ 继续描述修改，例如…   (↑)  ││                                  │
│               │  └───────────────────────────┘│                                  │
└──────────────┴──────────────────────────────┴─────────────────────────────────┘
```

**焦点顺序规则**：同一时刻只有一个主 CTA；对话区负责「叙事与决策」，预览舞台负责「事实与结果」；动效先把视线带到变化处，然后立刻退场。

---

## 3. 设计语言

### 3.1 Token 扩展（在现有 `@theme` 上只加不改）

〔现有〕[globals.css](../src/app/globals.css) 已有 `--color-bg/panel/panel-2/panel-3/line/line-2/ink/muted/dim/accent/accent-2/ok/warn/err` 与 `--font-sans/mono`。新增：

| 类别 | Token | 值 / 规则 | 用途 |
|---|---|---|---|
| Agent 色 | `--agent-mike` | `#22d3ee` | 分诊 / 领队（青） |
| | `--agent-emma` | `#a78bfa` | 产品规划（浅紫） |
| | `--agent-bob` | `#60a5fa` | 架构蓝图（蓝） |
| | `--agent-alex` | `linear-gradient(100deg,#8b6cff,#22d3ee)` | 构建 / 迭代（品牌渐变） |
| | `--agent-healer` | `#34d399` | 自愈（绿） |
| 动效 | `--dur-micro` | `140ms` | hover / press / 图标旋转 |
| | `--dur-base` | `220ms` | 卡片进出 / 胶囊展开 / 浮层 |
| | `--dur-slow` | `420ms` | 揭晓 / 折叠大卡 |
| | `--dur-hero` | `700ms` | 首页入场 / LaunchSequence 节点 |
| | `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | 默认（参考工程同款） |
| | `--ease-pop` | `cubic-bezier(0.34, 1.56, 0.64, 1)` | 勾选 / 徽标 / 小弹跳（慎用） |
| | `--ease-linear` | `linear` | 旋转 / 扫光 / 雷达 |
| 圆角 | `--radius-card` | `14px` | 消息 / 计划卡 / 探测 HUD |
| | `--radius-panel` | `18px` | 输入卡 / 浮层 |
| | `--radius-stage` | `24px` | 步骤胶囊 / 手机框 |
| 阴影 / 光 | `--shadow-card` | `0 12px 32px -18px rgba(0,0,0,.8)` | 卡片 |
| | `--shadow-pop` | `0 24px 60px -30px rgba(0,0,0,.85)` | 浮层 / 预览框 |
| | `--glow-accent` | `0 0 0 1px rgba(139,108,255,.35), 0 12px 40px -18px rgba(139,108,255,.55)` | 主 CTA / 输入卡 focus |
| 描边 | `--hairline` | `rgba(255,255,255,.08)` | 卡片内分隔 / 舞台浮层边 |
| 字号 | `--text-micro` | `11px / 16px` | 标签 / 遥测 |
| | `--text-body` | `13px / 22px` | 对话正文 |
| | `--text-title` | `15px / 22px` | 卡片标题 |
| | `--text-display` | `28px / 34px`（移动）/ `44px / 50px`（桌面） | 首页 H1 |
| 层级 | z-index 阶梯 | `0` 内容 → `10` 舞台浮层 → `20` 浮层 / 建议条 → `30` popover → `40` toast → `50` 弹窗 → `9999` 调试台 | 避免互相打架 |

**视觉纪律**：同一视口最多 2 层有效 `backdrop-blur`；大面积表面不使用 `filter: blur()` 动画；发丝线用 1px 或 `rgba` 细边；强调色只给主 CTA 与当前状态。

### 3.2 Agent 人格设定（参考 AgentPrinthead 角色化，而非通用 spinner）

| Agent | 职责 | 色 | 图标（lucide） | 思考态微文案 | 完成态文案 | 动效签名 |
|---|---|---|---|---|---|---|
| Mike | 分诊 / 领队 | 青 `--agent-mike` | `Radar` | 「让我看看谁来搭把手…」 | 「小队就位」 | 三节点连线路由依次点亮 |
| Emma | 产品方案 | 紫 `--agent-emma` | `ClipboardList` | 「把想法写成一页纸…」 | 「方案成形」 | 卡片从轨道展开 |
| Bob | 架构蓝图（按需） | 蓝 `--agent-bob` | `Boxes` | 「画一下页面和数据流…」 | 「蓝图就绪」 | 网格线逐条绘制 |
| Alex | 构建 / 迭代 | 品牌渐变 `--agent-alex` | `Code2` | 「开始搭界面，先搭骨架…」 | 「已交卷，等自检」 | BuildSketch 骨架块砌筑 |
| Healer | 自动修复 | 绿 `--agent-healer` | `HeartPulse` | 「别担心，我来修…」 | 「修好了」 | 红→绿状态翻转 + 修复清单 |
| Verifier（非 Agent，探测） | 运行时自检 | 青 | `ScanLine` | 「在真实浏览器里试跑 2.5 秒…」 | 「自检通过」 | 雷达扫描 + 倒计时环 |

**Nucleus Core（品牌思考标识）**：中心核心点 + 两条椭圆轨道弧。`thinking` 时轨道弧 `0.8s linear` 旋转、核心 `2s` 呼吸（对应参考工程 `AgentPrinthead` 的 0.8s 叶片旋转）；`done` 定格为稳态并叠绿色勾；`error` 叠琥珀 / 红色环。用于 Agent 头像（24 / 32 / 40px）、首页图标与空态；**禁止**再用通用 `LoaderCircle` 表示 Agent 状态（通用 spinner 只留给刷新、加载更多等系统操作）。

**AgentAvatar**：圆形渐变底 + 1.5px 描边角色色 + 16px 图标；`thinking` 时头像外圈走一条 90° 轨道弧（`conic-gradient` + `mask` 旋转），`done` 后缀小勾。头像旁必须同时有「名字 + 角色」文字，不只靠颜色。

### 3.3 动效语言

**分层与预算**

| 层 | 内容 | 时长 | 技术 | 约束 |
|---|---|---|---|---|
| L0 氛围 | 星尘、极光呼吸 | 循环 | 2D Canvas / CSS | 每页 ≤ 1 个 canvas；≤ 140 粒子；隐藏标签暂停 |
| L1 微交互 | hover / focus / press / 图标旋转 / 勾选 | 120–180ms | CSS transition | 只动 `transform / opacity / color / border-color` |
| L2 状态过渡 | 气泡入场、卡片展开 / 折叠、胶囊展开、建议条 | 220–280ms | CSS（grid-rows / scale / opacity） | 可被下一次状态打断；不阻塞输入 |
| L3 场景时刻 | LaunchSequence、BuildSketch 砌块、ProbeHud、预览揭晓、发布瞬间 | 300–700ms | CSS + WAAPI + Canvas | 一屏同一时刻只允许 1 个 L3；`reduced-motion` 全部退化为瞬时 |

**硬规则**
1. **不造假**：不出现无数据支撑的百分比；只展示真实 elapsed、`windowMs` 倒计时、已写入字节 / 行数 / 控件数、事件计数。
2. **不阻塞**：任何动效期间主 CTA 可点；揭晓遮罩 `pointer-events: none`；Plan 卡动画期间输入可用。
3. **可打断**：新事件到达时旧过渡直接让位（CSS transition 天然可打断；WAAPI 动画在组件卸载 / 状态切换时 `cancel()`）。
4. **循环克制**：同屏最多 2 个循环动画（星尘 + 当前 Agent 思考态）；`document.hidden` 时暂停 rAF / CSS 动画（`animation-play-state: paused`）；监听 `prefers-reduced-motion` 实时切换。
5. **降级策略**：

| 触发 | 行为 |
|---|---|
| `prefers-reduced-motion: reduce` | 星尘只画单帧；Core 稳态不转；BuildSketch 直接一次显示全部已达里程碑；ProbeHud 静态环 + 文本倒计时；预览揭晓 0ms；发布粒子不出现；入场动画改为瞬时 opacity |
| `hardwareConcurrency < 4` 或 `deviceMemory < 4` | 星尘粒子数 ÷ 3；关闭发布粒子与指针视差；其余保留 |
| 标签页隐藏 | 星尘 / 思考态 rAF 暂停；计时器继续按真实时间展示 |

### 3.4 文案规范（Voice & Tone）

**四条规则**：① 动词开头、说人话；② 状态文案说「谁在做什么」而不是「处理中」；③ 错误 = 原因 + 下一步；④ 可爱但克制（一句最多一个「~」，界面里不用 emoji 当图标）。

| 场景 | 现文案〔现有〕 | 建议文案 |
|---|---|---|
| 首页空态引导 | `描述你想做的应用，例如：一个支持分类和搜索的极简待办清单…` | 保留关键词，换成「描述你想做的应用，越具体越好；例如：一个支持分类和搜索的极简待办清单…」 |
| 规划中 | `正在分诊与规划…` | `Mike 正在看你的想法…` → `Emma 正在把想法写成一页纸…` |
| 构建中 | `Alex 正在构建（通常 30–90 秒）…` / `处理中…` | `Alex 正在搭页面骨架…` / `正在写交互逻辑…`（由 BuildSketch 里程碑驱动） |
| 运行时自检 | `运行时自检` | `在真实浏览器里试跑 2.5 秒…` |
| 自愈提示 | `已自动修复 N 个问题`（notice） | `Healer 修好了 1 个运行时错误，正在重新自检…` |
| 无版本 | `暂无版本` | `还没生成版本，先确认一下计划吧` |
| 对话空态 | `应用正在处理中，完成后对话记录会出现在这里…` | `小队正在集合，第一份方案马上出现在这里…` |
| 通用失败 | `生成失败，请重试` | `Alex 这次没写完（输出被截断）。点「重试」再来一次，或先调整计划。`（错误码 → 原因 → 出口，见 §8.3） |
| 自检超时 | — | `自检超时，按通过处理（已记录）。可以正常使用，也可以刷新预览再看一眼。` |
| 发布成功 | `已复制` | `发布链接已就绪，分享给任何人吧~` |
| 清空确认 | `确认删除？` | 保留（破坏性操作用词要冷、要明确） |

> **测试文本契约**：`待你确认`、`保存修改并生成`、`已保存`、`计划标题`、`恢复此版本`、`发布`、`固定版本`、`查看源码`、`把一句话`、灵感按钮名（如 `待办清单`）等被 `scripts/e2e.mjs` 断言的文本保持不变；趣味文案只加在辅助行 / toast / 卡片副标题。完整清单见 [附录 B](#附录-be2e-文本与选择器契约清单)。

---

## 4. 核心体验组件规格

> 组件命名建议放 `src/components/agent/*`（角色原子）与 `src/components/studio/*`（工作台场景），下文 §6 给目录。

### 4.1 StageRail 步骤胶囊（参考 `StepsPanel.tsx`）

**目标**：把「一次运行进行到哪了」做成悬浮在预览舞台顶部中央、可展开的 44px 胶囊；这是整个改版的「脊柱」。

- **数据**：纯函数 `deriveStageSteps(view: WorkspaceView): StageStep[]`（见 §5.2 / §6.3），步骤随事件增删：`需求理解 → 产品方案 → 架构蓝图? → 计划确认? → 构建 → 契约校验 → 运行时自检 → 自愈? → 就绪`。
- **收起态**：宽 `286px`、高 `44px`、圆角 `22px`、`bg-panel/90` + 发丝线 + 轻阴影；左侧状态图标（进行中 = 当前 Agent 的 Core 小图标旋转；完成 = `CircleCheck` 绿；失败 = `X` 红；等待 = `Circle` 暗）；中间当前步骤标题；右侧 `已完成 3/6` 或 `已完成` + 箭头（展开时 180° 翻转）。
- **展开态**：同宽纵向时间线：每步圆点 + 标题 + 副标题（进行中显示活动文案，其余显示提示，如「页面 / 数据 / 交互蓝图」）；`AnimatePresence` 等价用 CSS grid-rows 高度过渡 `220ms var(--ease-out)`。
- **行为**：生成中默认收起；用户手动展开则尊重用户选择直到本轮结束；**完成后 5s 自动收起消失**，期间提供 `×` 主动关闭（参考工程同款）；历史回放 / 刷新恢复的已完成项目**不出现**。
- **与全屏的关系**：工作台预览区顶部的 `running` 胶囊由 StageRail 取代（避免双重提示）；`notice` / `runError` 保留位置但不与之重叠。

**步骤推导表**

| step id | 出现条件 | 进行中判定 | 完成判定 | 副标题（展开态） |
|---|---|---|---|---|
| `understand` | 创建 / 重新规划流程 | `stage` mike / 无 triage | `triage` 到达 | `主体 / 复杂度 / 角色` |
| `plan` | 创建 / 重新规划流程 | `stage` emma | `plan_draft` / `plan_approved` | `标题 / 功能 / 交互要点` |
| `blueprint` | 创建 / 重新规划流程且 `triage.roles` 含 bob | `stage` bob | `plan_draft` | `页面 / 数据 / 交互蓝图` |
| `approve` | 创建 / 重新规划流程且 `mode === 'review'` | `status === 'awaiting_approval'` | `plan_approved` | `等你拍板（可编辑）` |
| `build` | 始终 | `status === 'building'` 或流式 `delta` | `verify` static 到达 / `version` | `单文件 HTML · 交互脚本` |
| `validate` | 始终 | `verify` 之前 | `verify(static)` | `9 项契约校验 + 截断检测` |
| `probe` | 始终 | `probe_request` 到 `POST /probe` 完成 | 探测 ok / 超时 warning | `隐藏 iframe · 2.5s` |
| `heal` | `verify(probe)` 失败 / `heal` 事件 | `status === 'healing'` | heal 版本生成且复验通过 | `依据错误最小修复` |
| `ready` | 始终 | `status === 'ready'` | — | `当前版本已保存` |

创建 / 重规划流程含 `understand → plan → blueprint? → approve? → build → validate → probe → (heal?) → ready`；编辑迭代流程只保留 `build → validate → probe → (heal?) → ready`。`error` 时当前步骤图标变红、标题变「运行中断」，展开卡显示错误摘要。

### 4.2 PlanCard 计划审批卡 2.0（参考 `actionCards.tsx` 的确认卡语言）

**目标**：把「裸表单」升级成「Emma 的方案卡」，同时**保持 E2E 可用**（等待审批时 `input[aria-label="计划标题"]` 可见可编辑；改动后按钮文案变 `保存修改并生成`）。

**结构（`awaiting_approval`）**
- **头**：`Emma` 头像 + `产品方案 v1` + 状态徽标（`待确认` 琥珀 / `已编辑` 紫 / `已批准` 绿 / `已过期` 红）+ 右侧「收起 / 展开」。
- **主体**：标题输入（无边框显示文字，hover / focus 出现下划线 + 流光，`aria-label="计划标题"`）；简介 textarea 自动增高；功能列表（只读时带勾 chip / 列表；编辑时按行 textarea，保留现有「一行一条」约定）；「交互要点」「Bob 架构蓝图」做成**默认折叠的 disclosure**（有值时显示数量，如 `交互要点 4`、`架构蓝图 · 3 页 / 2 数据表`），展开用 grid-rows 220ms。
- **底部**：主按钮渐变换 `批准并生成` / `保存修改并生成`（dirty 时）；次按钮 `重新规划`（loading 态转圈 + 禁用编辑）；右侧提示 `先改计划再批准 · ⌘/Ctrl+Enter 批准`；`planDirty` 时在头部显示琥珀小点 + 「未保存修改」。
- **批准后**：卡片折叠为**收据行**（标题 + `已批准 · 开始施工` + `按你的修改` 徽标（如 edited）+ 版本号），高度 `220ms` 收起；紧接着 `BuildSketch` 卡片自下而上入场。
- **重新规划**：按钮 loading；旧计划卡保留至新 `plan_draft` 到达，新卡到达时标题区做 160ms 交叉淡入并 bump `vN` 徽标。
- **过期 / 错误**：`CONFIRM_EXPIRED` 时显示「计划已过期，重新规划一份吧」并把 `重新规划` 设为主按钮；其他错误行内红条 + 可复制。
- **可访问性**：所有输入有 label；`⌘/Ctrl+Enter` 触发当前主按钮；`aria-live="polite"` 播报状态变化（计划到达 / 已批准 / 过期）。

### 4.3 BuildSketch 构建实时素描（替代 raw `<pre>`）

**目标**：把 30–90s 的构建流从「HTML 源码滚动」变成「看着应用被一块块搭起来」。

- **输入**：流式 HTML 片段（现有 `run.text` 滚动缓冲 3,200 字符可扩到 8,000 或保留全量于 ref，仅派生最近状态）；`extractSketch(partialHtml)` 纯函数（最多 120ms 节流一次）输出：
  - `telemetry`: `{ bytes, lines, controls, deltas, elapsedMs }`（`controls` = `<button|input|select|textarea` 出现次数；行数按 `\n`；字节按 UTF-8 长度）。
  - `milestones`: 已出现的关键节点 → 固定展示顺序：`文档骨架`（`<!doctype`/`<html`）→ `样式`（`<style`）→ `页面结构`（`<body` 或 `header/main/section` 首个）→ `交互控件 ×N`（第一个 `button/input`）→ `交互逻辑`（`<script`）→ `数据持久化`（`localStorage`）→ `收尾`（`</html>`）。
  - 里程碑**只增不减**，不预测未发生的事；不显示百分比。
- **视觉**：卡片顶部 `Alex · 正在搭建`（Healer 变体：`Healer · 正在修复`，绿色轨）；中间 2 列蓝图网格（`bg-dots` 低透明度 + 发丝线），每出现一个里程碑点亮一块（stagger 60ms，scale .96 + opacity）；底部遥测行：`已写入 436 行 · 18.2 KB · 7 个交互控件 · 12.3s`（等宽字体，数字变化不做跳字动画，避免闪烁）；卡片右上有 `生成中` 徽标（Core 小图标 + 文案，对齐参考 `GeneratingBadge`）。
- **原始输出**：卡片底部 `▸ 查看原始输出` disclosure，展开后显示现有等宽 `<pre>`（保留给开发者，不再默认展示）。
- **诚实边界**：里程碑只反映「已出现」，不承诺「还差几秒」；完成时直接切换为计划 / 版本卡，遥测保留一行总结（`436 行 · 18.2 KB · 45.0s`）。
- **性能**：`delta` 用 rAF / 60ms 合并后再 `setState`；解析在 `useMemo` 中按节流后的文本执行；测试用固定 HTML fixture 断言里程碑顺序与计数。

### 4.4 ProbeHud 运行时自检 + HealCard 自愈叙事

**ProbeHud**（覆盖在预览舞台左下角，`pointer-events: none`，仅展开按钮可点；不遮挡预览交互）
- **进行中**：36px 雷达（`conic-gradient` 扇形 `1.25s linear` 旋转 + 外圈倒计时环按 `probe_request.windowMs` 真实倒计时）+ 标题 `运行时自检` + 副标题 `在真实浏览器里试跑 2.5 秒…`；两行真实状态：`隔离沙箱已加载`（iframe load）/ `等待运行时事件`。不显示假的分步进度。
- **通过**：勾选弹出（`--ease-pop` 240ms）+ `自检通过`，1200ms 后自动淡出；StageRail `probe` 步骤打勾。
- **发现错误**：红 / 琥珀卡保留（不自动消失），列出至多 3 条 `issue.message`（来自真实 `runClientProbe`），标题 `发现 N 个运行时错误`；随后由服务端 `heal` 事件驱动切入修复态。
- **超时（`pass-with-warning`）**：琥珀信息条 `自检超时，按通过处理（已记录）`，不阻塞交付；与后端现有语义一致。
- **与探测逻辑解耦**：HUD 只读 `WorkspaceView` 的 `probe` 切片；现有隐藏 iframe + `POST /probe` 握手（`runClientProbe` / `triggerProbe`）不动，只补一个可选的 `ready` 回调用于「隔离沙箱已加载」。

**HealCard / Healer 叙事**
- `heal` 事件（进入 `healing`）→ 对话流插入/更新 `Healer` 卡：绿色轨 + `别担心，我来修…` + `发现 1 个运行时错误 · 正在最小修复`；错误列表可展开；构建完成后显示 `已修复 · 重新自检中…`。
- 复验通过 → 卡片收口为 `已修复 1 个问题`（绿勾）+ 折叠的「问题 → 修复说明」（来自 `heal` 事件 / `verify(probe)` 对比）；同时 toast `Healer 修好了 1 个运行时错误`。
- 达到熔断（`HEAL_BUDGET_EXHAUSTED` / 已 heal 仍失败）→ 卡片标题 `自检未通过，已保留可用版本`，列出 issue + 回滚 / 重试 / 返回首页入口；不出现「重试自愈」假按钮。
- 版本胶片中的 heal 版本加绿色轨 + `自动修复` 标签（现有 `KIND_META` 已有文案）。

### 4.5 PreviewFrame 预览舞台

- **框架保留**：桌面浏览器框 / 手机框、顶部版本徽标、`当前版本 / 候选版本 / 历史版本`、桌面 / 手机切换、刷新 / 查看源码 / 新窗口 / 发布。
- **设备切换平滑化**：统一为一个容器 `data-device="desktop|mobile"`，用 CSS 过渡 `width / max-width / height / border-radius / padding / border-width`（`300ms var(--ease-out)`）；**保持同一 DOM 位置与 `iframe key={iframeUrl}`**，切换设备不重挂载 iframe（生成应用的 localStorage 状态不丢；e2e 已依赖此行为，改版后加断言）。
- **新版本揭晓（Preview Reveal）**：仅当「本轮运行产生的新版本」成为预览时触发（initial / edit / heal；切历史版本 / 回滚只做 160ms opacity 交叉淡入，不揭晓）。遮罩层：径向暗角 + 一条 1px 青紫渐变扫描线自上而下 `420ms` + 四角定位角标 + 顶部 `v2 已就绪` 胶囊（Core 稳态 + 绿点）；`pointer-events: none`；`reduced-motion` 直接跳过。
- **版本徽标翻转**：`v1 → v2` 数字在 200ms 内 `translateY` 切换 + 轻微高亮；同时版本胶片插入新项（滑入 220ms）。
- **刷新**：点击后图标旋转至 iframe `onLoad`（最多 1.2s 兜底停止）；后台自检的探测 iframe 与可见预览互相独立（现状保持）。
- **发布**：现有 popover 结构与文案保留；新增——
  - 复制成功：按钮 ✓ 变形 + toast `链接已复制`；`发布模式` 切换用滑块感高亮；
  - **发布瞬间**：本次会话内首次「发布成功」或切换发布模式成功时，从触发按钮中心爆发 12–16 颗品牌色粒子（WAAPI，600ms，单次；`fixed` 覆盖层不占布局；`reduced-motion` / 低端机 / 标签页隐藏时不渲染）+ 稳定的成功反馈（✓ 变形 + toast `发布链接已就绪，分享给任何人吧~`）；复制链接、重复打开 popover 不触发粒子；细则见 §12 Q4；
  - 发布 popover 加一行「当前发布版本：v2 · 始终最新 / 固定」状态摘要，避免误操作。

### 4.6 Composer 2.0（参考 `composer.tsx` 的浮层卡语言，但保留 textarea）

- **不照搬**参考工程的 `contentEditable` 内联 token（IME / 光标 / 测试复杂度高）；保留受控 `<textarea>`，作为工作台 DOM 中**最后一个 textarea**（e2e 用 `textarea.last()`）。
- **外观**：浮动圆角卡（`bg-panel` / `border-line`），`focus-within` 切到 accent 描边 + `--glow-accent`；`rows=2`，自动增高到 8 行后内部滚动。
- **建议条（Suggestion tray）**：位于输入卡上方；`ready` 且无运行中时展示 `QUICK_EDITS`（保留「填充到输入框并聚焦」行为，不自动发送）+ 可选「发布应用」；入场 200ms 上滑；可整体关闭（本次会话记住）。`awaiting_approval` 时不显示（把注意力留给计划卡）。
- **发送按钮三态**（对齐参考 `SendButton`）：
  - `idle`：渐变圆钮 + 上箭 / Sparkles；空输入禁用置灰；
  - `loading`（已发请求、尚未收到首个事件）：20% 底色 + 刻度环旋转；
  - `terminate`（流式进行中）：停止方块；点击 → `AbortController.abort()` → 走既有 `CANCELLED` 语义（配额返还、状态收敛）；若服务端未及时感知断连，以 SSE 终态为准并 toast 说明。
  - 需要把 `AbortController.signal` 传入 `streamPost`（当前 `WorkspaceClient.startRun` 未传）并把 `HomeClient` 的停止按钮统一成同款状态。
- **快捷操作**：Enter 发送、Shift+Enter 换行（保留）；输入 ≥ 90% 上限时显示字数计数；`awaiting_approval` 时 placeholder「先确认计划，或在上方修改」并禁用发送；`running` 时输入只读、按钮变停止。

### 4.7 VersionFilmstrip 版本胶片（左侧栏轻改）

- 保留 248px 三栏与现有结构（e2e 用 `aside button` 含 `v1` 定位）。
- 版本卡左侧 2px 类型色轨：initial 紫 / edit 天青 / heal 绿；heal 卡附 `自动修复` 小标签与修复摘要；当前版本加柔光环 + `当前` 标签；hover 显示「预览此版本」提示；键盘可聚焦切换。
- 新版本插入：卡片从上方滑入 + 150ms 高亮扫过；历史 / 当前切换只更新预览与顶部徽标（不揭晓）。
- 空态：`还没生成版本，先确认一下计划吧`。

### 4.8 Toast 与反馈

- 新增全局 `ToastViewport`（`createPortal(document.body)`，底部居中桌面 / 顶部居中移动），最多同时 3 条，2.4s 自动消失（错误 4s，可手动关闭）；类型 `info / success / warn / error`，可带一个轻量 action（如「查看」）。
- `aria-live="polite"`；`reduced-motion` 下只做淡入淡出；不阻挡点击。
- 替换现有单条 `notice` 状态：发布、复制、回滚、删除、自愈完成走 Toast；持久性错误（构建失败 / 计划过期）留在对话流卡片里，不同时弹 toast 重复打扰。

### 4.9 首页 LaunchSequence + 灵感种子（2026-12-22 已定：原地 LaunchSequence 后再进工作台）

- **灵感种子**：现有 5 个示例按钮升级为小卡片（图标块 + 标题 + 一句话承诺，如「待办清单 · 分类 / 筛选 / 进度」），保留可访问名包含原 label（`待办清单` 等）；入场 0.7s 错峰淡入上移（对齐参考 `home-enter`）。
- **输入卡**：外层加一圈 1px 流光描边（`conic-gradient` 旋转 `6.4s linear`，对齐参考 `.animate-border-spin`），仅在 `:focus-within` 或 `creating` 时显示，其余时间隐藏（避免常驻动画）。
- **提交后**：输入卡收成「任务条」，下方展开 LaunchSequence：
  - 阶段轨道：节点按 `triage.roles` 实际角色 + 审批门（review）+ Alex + 自检动态生成；当前节点 Core 旋转，完成节点打勾并连线点亮（`--dur-hero` 交错 80ms）。
  - 分诊揭晓：团队角色卡错峰弹出（每张 60ms），附 `triage.summary` 与跳过理由；
  - 计划到达：迷你计划卡展开（标题 / 摘要 / 功能前 3 条）→ review 模式随即进入工作台（带 `chat-enter` 260ms 淡入上移）；fast 模式继续显示 BuildSketch 迷你遥测与探测倒计时，到 `probe_request` 时进入工作台。
  - **不展示 raw delta**（首页当前 `<pre>` 移除；需要时同 BuildSketch 的「查看原始输出」）。
- 跳转衔接：`router.push('/project/:id')` 前保留当前画面，进入后工作台整页 `animate-chat-enter`（220ms），避免白屏闪跳；P1 再评估 View Transitions API。

### 4.10 Ambient Starfield 星尘层（参考 `stardust-field.tsx`）

- 纯 2D Canvas（不引 Three.js）：白点按深度分层（近亮大 / 远暗小），缓慢漂移 + 呼吸闪烁；`count=140` 桌面 / `60` 移动；`opacity=0.5`；`maxSize=2.2`；`dpr = min(devicePixelRatio, 2)`。
- 容器负责定位与径向遮罩（舞台与首页使用 `radial-gradient(ellipse at 50% 42%, #000 18%, transparent 70%)` 同款思路）；`aria-hidden`；`pointer-events: none`。
- 生命周期：`ResizeObserver` 适配；`visibilitychange` 暂停 rAF；`prefers-reduced-motion` 只画一帧；组件卸载取消 rAF 与监听；物理上限 0.3ms/帧。

---

## 5. 前端架构（一）：状态、事件与渲染

### 5.1 分层与单向数据流

```
  Server（Store / Orchestrator / SSE v1 契约冻结，不改协议）
      │  REST：ProjectDetailDTO（初始注入 + refreshDetail）
      │  SSE ：project / stage / triage / plan_draft / plan_approved / delta / verify /
      │        probe_request / heal / version / error / done
      ▼
  src/lib/client/sse.ts  streamPost()  ──〔新增〕AbortSignal、rAF 合并节流、可选 onDelta 批处理
      │  dispatch(action)
      ▼
  src/lib/view/workspace.ts  workspaceReducer(state, action)  ← 纯函数、Node 可测
      │  state: WorkspaceViewState
      ├─ selectors → deriveStageSteps / derivePlanCard / deriveBuildSketch /
      │              deriveProbeHud / deriveVersionFilm / derivePreview
      ▼
  components/studio/*  （展示组件：只接 ViewModel + 回调，不直接 fetch）
      │  intents（SEND_EDIT / APPROVE / EDIT_PLAN / REPLAN / ROLLBACK / PUBLISH / CANCEL …）
      ▼
  hooks（useRunStream / useProbeLoop / usePlanEditor / usePreviewFrame …）→ 调 API → 回到事件
```

**边界规则**：
- `src/lib/view/*` 只做「事件 / DTO → 可渲染模型」的纯变换（与现有 `src/lib/contracts` 的纯函数同风格，Node 直接跑单测）；不碰 DOM、不 fetch。
- 组件不写业务状态机：`WorkspaceClient` 从 1,200 行收敛为「组合 + 少量本地 UI 状态」，目标单文件 ≤ 300 行（参考工程 v2 迁移把 8,679 行拆到 hooks + sections 的思路，但只拆我们真实需要的部分）。
- 不引入 Redux / Zustand：React state + 纯 reducer 足够；Toast 用一个极小的外部 store（`useSyncExternalStore`）供任意组件触发。

### 5.2 UI 投影状态机

服务端 7 状态机不变；前端把它投影成「场景」，每个场景固定回答 §0 的体验三问：

| 服务端状态 | StageRail 当前步 | 对话区主卡 | 预览舞台 | Composer | 允许动作 |
|---|---|---|---|---|---|
| `planning`（首页/或刷新） | 需求理解 / 产品方案 | LaunchSequence（首页） | 未进入 | 只读 + 停止 | 停止 |
| `awaiting_approval` | 计划确认 | PlanCard（可编辑） | 空态引导 / 旧版本 | 禁用（提示先确认） | 批准 / 保存修改 / 重规划 |
| `building` | 构建 | BuildSketch（或 Healer 变体） | 旧版本 + 微弱 dim | 只读 + 停止 | 停止 |
| `verifying` | 运行时自检 | 探测/进度卡（与 HUD 呼应） | 候选版本 + ProbeHud | 禁用 | —（等 POST /probe） |
| `healing` | 自愈 | HealCard + BuildSketch | 候选版本 + ProbeHud 修复态 | 禁用 | — |
| `ready` | 已完成（5s 后收起） | 完成卡 / 最近结果卡 | 当前版本（新版本触发揭晓） | 可用 + 建议条 | 迭代 / 切版本 / 回滚 / 发布 / 删除 |
| `error` | 运行中断 | 错误卡（原因 + 重试 / 重规划 / 返回） | 旧版本保留或空态 | 视状态（有旧版本且 ready 才解锁） | 重试 / 重规划 / 回滚 / 返回首页 |

**刷新恢复（非终态）**：保留现有「检测非终态 → 每 2.5s 轮询 `GET /api/projects/:id`」；新增由快照重建的**恢复态**：StageRail 显示「恢复运行状态…」；恢复出来的历史卡**不重播入场 / 揭晓 / 粒子**（首次水合 `hydrated=true` 抑制 L3 动效）；若处于 `verifying` 且客户端在线，继续走现有自动探测循环（注意清理旧的 `probingRef` / 定时器）。

### 5.3 SSE / 本地事件 → UI Action → 动效映射（核心契约）

| 事件（现有 SSE v1） | reducer action | 受影响视图 | 动效 / 反馈 |
|---|---|---|---|
| `project`（首页创建） | `project/created` | LaunchSequence 初始化 | 输入卡收拢 220ms；轨道出现 |
| `stage` | `stage/set` | StageRail 当前步、Launch 轨、Agent 微文案 | 节点脉冲 220ms；旧步打勾 |
| `triage` | `triage/set` | 团队角色卡、Bob 步骤是否出现 | 角色卡 stagger 60ms；线路点亮 |
| `plan_draft` | `plan/draft` | PlanCard（新建 / 版本 bump） | 卡片展开 280ms；`vN` bump |
| `plan_approved` | `plan/approved` | PlanCard → 收据；解锁构建 | 折叠 220ms；BuildSketch 入场 220ms |
| `delta` | `build/delta`（合批） | BuildSketch 遥测 + 里程碑 | 里程碑块点亮 180ms；遥测数字直更（不做跳字） |
| `verify`（static） | `verify/static` | StageRail validate、校验行 | 勾选 pop 200ms；失败红条 |
| `probe_request` | `probe/start` | 隐藏 iframe 探测启动；预览切候选 | ProbeHud 雷达出现 200ms；StageRail 前进 |
| `POST /probe` 返回 / 轮询 | `probe/finish` | ProbeHud 结果、StageRail probe | 通过：勾选 + 1200ms 淡出；失败：HUD 保留 + 抖动 1 次（≤ 4px） |
| `heal` | `heal/start` | HealCard、StageRail heal | 卡片入场 220ms；红→绿翻转 240ms |
| `version` | `version/insert` | 版本胶片、预览源、完成卡 | 胶片插入 220ms；新版本触发揭晓 420ms |
| `error` | `error/set` | 错误卡、StageRail 中断 | 红条入场 180ms；无弹窗打断 |
| `done` | `run/done` | 运行收口、Composer 解锁、StageRail 完成 5s 收起 | 完成卡淡入；toast（可选） |
| REST：批准 / 编辑 / 重规划 / 回滚 / 发布 / 删除 | `intent/*` | 对应按钮 loading / toast | 按钮 loading 态；成功 toast；发布粒子 |

> 所有新动画**不得**依赖事件精确到达时间做测试断言；E2E 只断言持久状态（文本 / `data-state` / `aria-*`）。

### 5.4 流式渲染与性能策略

- **delta 合批**：`useRunStream` 在 `onEvent` 中把 `delta` 追加到 `ref` 缓冲，`requestAnimationFrame`（或 60ms 节流）提交一次 `dispatch(build/delta)`；同时保留现有滚动窗口策略（改为 8,000 字符或完整文本 + 派生节流，避免每 token `setState`）。
- **派生隔离**：把 `PlanCard`、`VersionFilmstrip`、`PreviewFrame` 用 `React.memo` 包住；构建期间的 `delta` 更新只触发 `BuildSketch` 与 StageRail 的重渲染；`startTransition` 包裹非紧急派生（如资源统计 / 胶片），避免阻塞输入。
- **计时**：`useElapsed(running)` 用 150ms 间隔（现有）或 rAF 合批，不进入 SSE 状态。
- **原始 `run.text` 保留**：仅 `BuildSketch` 的「查看原始输出」与错误排查使用；不在默认视图出现。
- **清理**：所有 rAF / interval / AbortController / 隐藏 iframe / WAAPI 动画在 unmount 或状态切换时清理（StrictMode 双挂载安全：沿用现有 `probingRef` 守卫思路）。

### 5.5 预览沙箱与边界（现状保持）

- 第二 origin + `sandbox` 不变；宿主**无法**读取 iframe 内部 DOM（跨 origin），所以所有「揭晓」只能是舞台外框 / 遮罩层动效，**不**尝试扫描生成物内容。
- 隐藏探测 iframe（`bridge=1&probe=...`）与可见预览（`bridge=0&perf=1` 当性能台可用）保持分离；ProbeHud 只读取本地探测结果，不新增脚本注入。
- `PerfConsole` 的预览探针（`perf=1`）继续工作，用于性能验收（§6.6）。

---

## 6. 前端架构（二）：目录、模块与性能预算

### 6.1 建议目录（只新增，现有路径尽量不动）

```
src/lib/view/                 ← 新增：纯 view-model（Node 单测，零 DOM）
  workspace.ts                 workspaceReducer + 初始 state + actions（SSE / REST / UI intent）
  stageRail.ts                 deriveStageSteps(view) → StageStep[]
  buildSketch.ts               extractSketch(partialHtml) → milestones + telemetry
  planCard.ts                  derivePlanCard(view)：状态 / 是否 dirty / 按钮文案
  copy.ts                      文案表（状态 / 角色 / 错误码 / 空态；支持 {占位} 插值）
  workspace.test.ts            上述模块单测（加入 package.json test）
  stageRail.test.ts
  buildSketch.test.ts
  planCard.test.ts
  copy.test.ts
src/components/agent/         ← 新增：角色原子
  AgentAvatar.tsx             头像 + 角色色 + thinking 轨道弧 + done 勾
  AgentCore.tsx               Nucleus Core（静态 / thinking / done / error）
  AgentBadge.tsx              「Alex · 正在搭建」胶囊（头像缩略 + 文案）
src/components/studio/        ← 新增：工作台场景组件
  StageRail.tsx               步骤胶囊（收起 / 展开 / 5s 自动关闭）
  PlanCard.tsx                计划审批卡 2.0（读 / 编 / 批准收据 / 过期）
  BuildSketch.tsx             构建素描 + 遥测 + 原始输出 disclosure
  ProbeHud.tsx                自检雷达 / 结果
  HealCard.tsx                自愈叙事卡
  PreviewFrame.tsx            设备框 + 揭晓层 + 工具条 + 发布 popover（可继续复用现有）
  VersionFilmstrip.tsx        左侧版本胶片
  Composer.tsx                输入卡 + 建议条 + 三态发送 / 停止
  LaunchSequence.tsx          首页启动序列
  ToastViewport.tsx           全局 toast
  hooks/
    useRunStream.ts           SSE 消费 / 合批 / abort / 恢复
    useProbeLoop.ts           现有 triggerProbe 循环（从 WorkspaceClient 抽出）
    usePlanEditor.ts          计划草稿 / dirty / 重置 / 校验
    usePreviewFrame.ts        预览 URL / load 状态 / 揭晓触发 / 设备
    useReducedMotion.ts       matchMedia 订阅
    useLowEndDevice.ts        hardwareConcurrency / deviceMemory 启发式
src/components/motion/        ← 新增：动效原语
  Starfield.tsx               2D Canvas 星尘
  Reveal.tsx                  CSS 入场包装（尊重 reduced-motion）
  SparkBurst.tsx              WAAPI 粒子（发布瞬间；无依赖、可关闭）
  AnimatedNumber.tsx          可选：版本号翻转（只用 transform）
src/app/globals.css           ← 追加：motion tokens、@keyframes（orbit / border-spin / shimmer /
                                radar / scan-reveal / chat-enter / toast-in）与 reduced-motion 块
```

**保留在现有位置**：`src/lib/client/sse.ts`（补 signal 透传 / 批处理钩子）、`src/components/WorkspaceClient.tsx`（收壳为组合层）、`HomeClient.tsx`（保留创建逻辑 + 接入 LaunchSequence）、`PublishedView.tsx`、`DebugClient.tsx`、`src/components/perf/*`、`src/lib/perf/*`。

### 6.2 组件边界与数据契约

| 组件 | 输入（ViewModel / props） | 事件（intents） | 拥有状态 | 不应做 |
|---|---|---|---|---|
| `StageRail` | `steps: StageStep[]`, `visible`, `onDismiss` | —（纯展示） | 展开 / 收起、5s 关闭计时 | 不自己推步骤、不读 SSE |
| `PlanCard` | `plan: PlanCardView`（含 `mode`, `dirty`, `status`）, `disabled` | `onChange(draft)`, `onApprove`, `onReplan` | 表单草稿、折叠展开 | 不发请求、不拼 URL |
| `BuildSketch` | `sketch: BuildSketchView`（milestones + telemetry + rawText） | `onRetry?`（错误态） | 原始输出 disclosure | 不做解析（解析在 `lib/view`） |
| `ProbeHud` | `probe: ProbeView`（phase / issues / windowMs / elapsed） | `onToggleDetail?` | 展开详情 | 不创建 iframe、不 POST |
| `HealCard` | `heal: HealView`（issues、repaired、blocked） | `onRollback?` / `onRetry?` | 展开详情 | 不判断是否还能自愈（用服务端结果） |
| `PreviewFrame` | `preview: PreviewView`（url、version、device、revealKey、loaded） | `onDevice`, `onRefresh`, `onOpenCode`, `onPublish*` | 设备选择（可持久化） | 不直接调 publish API（由 hook 做） |
| `VersionFilmstrip` | `versions: VersionView[]`, `currentId`, `previewId` | `onPreview(id)` | — | 不做回滚（舞台顶部按钮负责） |
| `Composer` | `value`, `mode`, `runState`, `suggestions`, `placeholder` | `onSend`, `onStop`, `onChange`, `onPickSuggestion` | 输入焦点 / 自动增高（DOM 测量） | 不持有 run 状态 |
| `LaunchSequence` | `launch: LaunchView`（stages, triage, plan?） | `onStop` | — | 不导航（导航由 hook 决策） |
| `ToastViewport` | store snapshot | `dismiss` | — | 不进 reducer 持久状态 |

### 6.3 Hooks 与纯函数边界

- **纯函数（全部 Node 单测）**：`workspaceReducer`（事件 + intent 归约）、`deriveStageSteps`、`extractSketch`、`derivePlanCard`、`copy.ts` 插值、`buildLaunchView`、`rateErrorCopy(code)`。
- **Hooks**：
  - `useRunStream`：包装 `streamPost`，提供 `start({url, body, kind, headers})`、`stop()`（AbortController）、delta 合批、错误归一；与现有 `startRun` 行为对齐（幂等键、`probe_request` 触发探测、`done` 刷新详情）。
  - `useProbeLoop`：现有 `triggerProbe` 迁移；增加 `onReady` 回调（HUD 真实状态）与 `onFinish`（HUD 结果）。
  - `usePlanEditor`：草稿 → dirty → 提交 payload 的 `normalizePlan`；保留现有行为（`planDirty` 决定 `approve` 或 `edit`）。
  - `usePreviewFrame`：`iframeUrl`、`loaded`、`revealing`（由 `version/insert` + `status` 派生）、设备状态（可写入 localStorage `nucleus:device`）。
  - `useReducedMotion` / `useLowEndDevice`：`matchMedia` 订阅 + `useSyncExternalStore`；服务端渲染默认 `false`，客户端水合后更新（避免 hydration 不一致：不要在首帧渲染依赖随机值 / 客户端检测的结构）。
- **状态归属**：服务端事实（project / messages / versions / plans / runs）+ 投影（reducer）在 `WorkspaceClient` 顶层；纯 UI 偏好（设备、侧栏、建议条关闭、Toast）留在组件或 localStorage；不引入跨页全局 store。

### 6.4 动效实现架构（CSS-first，零新增运行时依赖）

- **P0 决策（2026-12-22 已定）：不引入 `framer-motion` / `motion`**。理由：Nucleus 当前依赖克制（Next 16 + React 19 + Tailwind v4 + lucide）；本设计的 90% 动效可用 CSS transition / `@keyframes` / `grid-template-rows` 过渡完成；少量一次性粒子用 Web Animations API（`element.animate`）；星尘用 Canvas 2D。参考工程用 `motion` 是因为其交互状态极多（400+ 集成测试），我们不需要为同样的表达付 30–40KB gzip 与学习成本。
- **何时重新评估**：出现需要跨 DOM 节点共享布局动画（`layoutId` 级：消息重排、可拖拽浮层、列表重排）或复杂打断 / 手势时，再评估引入 `motion`，预算 ≤ 40KB gzip 且按需 `dynamic import`。
- **统一动效原语**：CSS 自定义属性 + 工具类（`.motion-fade-up`、`.motion-pop`、`.motion-shimmer`、`.motion-scan`、`.motion-orbit`）；组件只引用 token，不写散落魔数；`@media (prefers-reduced-motion: reduce)` 统一在 `globals.css` 将时长压到 `0.01ms`、关闭循环。
- **WAAPI 粒子**（`SparkBurst`）：点击坐标计算 12–16 粒子目标向量，`transform: translate + scale + opacity`，600ms `ease-out`，`finished.then(remove)`，unmount cancel；`reduced-motion` / 低端机直接不渲染。
- **Canvas 星尘**：独立组件，`dpr` 上限 2；隐藏标签暂停；`prefers-reduced-motion` 画一帧；不参与 React 渲染循环。

### 6.5 性能预算与测量

| 指标 | 预算 | 测量方式 |
|---|---|---|
| 交互动效响应 | press / hover 反馈 ≤ 100ms 可见 | 目测 + `Performance` 面板 |
| 动画帧率 | 1440×900 桌面 ≥ 55 fps；无由动效引起的 >50ms 长任务 | `PerfConsole`（`?perf=1`）性能 Tab：FPS / p95 帧间隔 / 长任务 |
| CLS | ≤ 0.05（入场只动 transform / opacity，不推挤布局） | PerfConsole Vitals + Lighthouse |
| LCP / INP | LCP ≤ 2.5s（生产构建本地）；INP ≤ 200ms | PerfConsole Vitals |
| 额外 JS | Workspace 首屏较当前 +≤ 25KB gzip；P0 不新增依赖 | `pnpm build` 路由 chunk 对比 |
| 星尘 | ≤ 140 粒子；≤ 0.3ms/帧；隐藏暂停；低端减半 | 代码常量 + PerfConsole |
| BuildSketch | 解析节流 ≥ 120ms / 次；单次 ≤ 2ms | 单测基准 + Performance |
| 长列表 / 重渲染 | 构建期 `delta` 只触发 BuildSketch / StageRail；消息列表 memo | React DevTools Profiler |
| 预览 iframe | 宿主动效不影响生成应用运行（第二 origin 隔离） | PerfConsole「预览 iframe」区 |
| 内存 | 事件 / 定时器 / rAF / iframe 全清理；无泄漏增长 | 长会话抽测 |

### 6.6 可观测与调试（复用现有三件套）

- `?perf=1`（`PerfConsole`）〔现有〕：Frontend 性能 Tab + 事件 Tab（含 `stream/sse`、`network/fetch`、`preview` 探针）直接用于验收 §6.5，并可在其事件 Tab 里排查 «为什么动画卡 / 为什么某接口慢»。
- `/debug` 调试工具台〔现有〕：LLM 上下文与试跑；体验排查链路「页面表现 → PerfConsole 事件 → /debug 上下文」。
- `/admin` 线上运维台〔现有〕：runs 聚合。
- P2〔后续〕：参考 `AgentDebugPanel` 的「实况 / 轮次 / 网络」信息架构，在 `PerfConsole` 里增加「实况」视图（把 `useRunStream` 的事件时间线 + SSE 原始帧 + 当前阶段合并展示）；P0 不新增入口，保持主体验干净。

---

## 7. 可访问性、移动端与降级

**可访问性**
- 键盘闭环：`Tab` 可到计划卡所有字段与按钮；`⌘/Ctrl+Enter` 批准（计划卡聚焦时）；`Esc` 关闭 popover / 搜索 / 弹窗（不关闭正在输入的编辑器）；焦点可见（`focus-visible` 2px accent ring，沿用现有按钮样式）。
- 语义：`role="status"` / `aria-live="polite"` 用于阶段变化、自愈完成、发布成功（节流，不逐 token 播报）；`aria-pressed` 用于模式切换 / 设备切换；`aria-expanded` 用于胶囊 / disclosure；图标按钮必须有 `aria-label` + `title`。
- 不只靠颜色：状态同时用图标 + 文案（Step 状态、错误、heal 版本）。
- 对比度：`text-muted` / `text-dim` 在深色底上用于次要信息，不用于关键 CTA 文案；正文 ≥ 13px。
- 触摸目标：移动端可点区域 ≥ 40px（图标按钮 36–40px 加 padding 命中区）。

**移动端（≤ 768px）〔P1〕**
- 工作台：顶部保留项目标题 + 状态徽标 + 版本选择；主体改为「协作 / 预览」两段式切换（默认当前活跃视图：运行中 → 协作；就绪 → 预览），StageRail 胶囊固定在预览视图顶部；Composer 固定在底部并处理 `safe-area-inset-bottom`；版本胶片收到抽屉（顶部 v 徽标点击打开）。
- 首页：输入卡全宽、灵感种子横向滚动、LaunchSequence 轨道纵向展开。
- 保持 390px 无横向溢出（沿用现有 e2e 断言）。

**降级矩阵**

| 场景 | 行为 |
|---|---|
| `prefers-reduced-motion` | 见 §3.3 降级表；所有状态与功能完整 |
| 低端设备（核心 < 4 或内存 < 4GB） | 星尘 ÷3、无发布粒子 / 指针视差；其余正常 |
| 标签页隐藏 | 星尘 / 思考态 / 计时 rAF 暂停，恢复按真实时间 |
| WebGL 不可用 | 本设计无 WebGL 依赖，不受影响 |
| 浏览器不支持 `startViewTransition` | 不使用该 API（P0 用 CSS 过渡），无影响 |
| JS 动画 API 不可用（极旧） | 退化为瞬切；状态仍由文本 / aria 表达 |
| 预览 iframe 加载失败 | 保留画布内错误态 + 重新加载（沿用现有可能新增：当前已有空态/加载态；在 `PreviewFrame` 加 `onError` 兜底与重试按钮） |

---

## 8. 测试与验收（体验 DoD）

### 8.1 单元测试（Node `node --test`，无 DOM）
- `workspace.test.ts`：reducer 处理全量 SSE 事件顺序 + 乱序 / 未知事件忽略；intent 幂等；恢复态重建；`error` 收口。
- `stageRail.test.ts`：9 种状态 × review/fast × simple/complex 的步骤列表与当前步；heal 条件步骤。
- `buildSketch.test.ts`：空文本 / 半截 HTML / 完整 HTML / 只有脚本 / 出现回退（只增不减）的里程碑与遥测；HTML 字符串含 `<` `\n` 的边界。
- `planCard.test.ts`：dirty / 按钮文案 / 过期 / 批准收据。
- `copy.test.ts`：错误码 → 文案兜底、插值缺参不抛错。
- 保持现有全部单测全绿（新增用例计入 README / CLAUDE 的测试计数）。

### 8.2 E2E 增量（Playwright，mock 模式）
保留现有 11 项断言（文本契约见附录 B）；新增 4 项：
1. **LaunchSequence**：首页提交 → 出现阶段轨道 / 分诊角色卡 → 进入工作台；期间不出现 raw `<pre>` 默认可见（`details` 收起）。
2. **StageRail + PlanCard**：审批态「待你确认」+ 标题输入可见；编辑标题后按钮变「保存修改并生成」；批准后 StageRail 进入「构建」并在就绪后显示「已完成」、5s 后消失（可用 `data-testid` 等待，不依赖动画时长）。
3. **ProbeHud + Heal 叙事**：构建后出现自检 HUD（`data-testid="probe-hud"`）；注入 bug 流程里出现 Healer 修复卡 / 版本胶片 heal 标记；就绪后 HUD 收口。
4. **降级 / 移动端**：`page.emulateMedia({ reducedMotion: 'reduce' })` 下 `.starfield canvas` 不进入动画（或以 `data-reduced` 断言静态）；390px 下无横向溢出；移动端「协作 / 预览」切换可用。

### 8.3 错误文案映射（错误信封 `error.code` → 人话 + 出口）

| code | 文案方向 | 出口 |
|---|---|---|
| `LLM_TRUNCATED` / `LLM_BAD_OUTPUT` | 「模型这次没写完 / 输出不符合契约」 | 重试 / 修改计划 |
| `VALIDATION_FAILED` / `RETRY_EXHAUSTED` | 「产物没通过校验，已自动重试一次」 | 重试 / 简化需求重规划 |
| `PROBE_RUNTIME_ERROR` / `HEAL_BUDGET_EXHAUSTED` | 「应用跑起来有报错，自愈次数已用完」 | 回滚旧版本 / 重试 / 修改需求 |
| `CONFIRM_EXPIRED` | 「计划已过期，请重新规划」 | 重新规划（主按钮） |
| `QUOTA_EXCEEDED` / `RATE_LIMITED` | 「今日额度用完 / 请求太频繁」+ 恢复时间 | 稍后再试 / 返回首页 |
| `STATE_CONFLICT` / `INTERRUPTED` / `CANCELLED` | 「任务状态已变化 / 被中断 / 已取消」 | 刷新详情 / 重新发起 |
| `LLM_TIMEOUT` | 「模型响应超时，结果未知」 | 重试（注意幂等） |
| 未知 code | 「出了点小状况」+ traceId 可复制 | 重试 / 返回首页 |

### 8.4 体验验收（人工走查清单）
- [ ] 5 秒第一印象：首页不滚动就能看到主 CTA + 氛围 + 示例
- [ ] 从提交到 ready 全程无空白等待（每个阶段有胶囊 / 卡片 / 遥测 / 倒计时之一）
- [ ] 构建过程不出现裸 HTML（默认）；「查看原始输出」可展开
- [ ] 计划卡可读可改；批准有收据折叠；replan 有 loading；过期有出口
- [ ] 自检 HUD 真实反映 2.5s 窗口；错误列表来自真实探测；Heal 叙事与版本对应
- [ ] 新版本揭晓只在「本轮新版本」触发；历史切换不重复播动画
- [ ] 发布成功有 toast / 微反馈；复制可用
- [ ] `reduced-motion` 下所有循环 / 粒子 / 揭晓静止，功能不变
- [ ] 键盘可完成主链路；焦点可见；无只靠颜色的状态
- [ ] PerfConsole：FPS ≥ 55、无动效引起的长任务、CLS ≤ 0.05
- [ ] 现有 smoke / e2e 全绿；截图（首页 / 发射 / 计划 / 构建 / 探测 / 自愈 / 揭晓 / 发布）归档 `.screenshots/ux-*.png`

---

## 9. 实施计划与优先级

> 工作量估算按 AI 结对实际速度、含自测；可作为本轮剩余时间的排期依据。原则：**先状态层、再骨架、再皮肤**；每一步都保持可运行、可回归。

### P0 · 最小惊艳交付（本期目标）

| 顺序 | 工作 | 产出 / 文件 | 估时 | 验收 |
|---|---|---|---|---|
| 1 | 基础层 | `globals.css` 追加 motion tokens / keyframes / reduced-motion；`src/lib/view/copy.ts` + 测试；`motion/Starfield.tsx`、`motion/Reveal.tsx`、`motion/SparkBurst.tsx`；`agent/AgentAvatar.tsx`、`AgentCore.tsx`、`AgentBadge.tsx`；`studio/ToastViewport.tsx` | 1.5–2h | 页面可看到星尘与角色头像；reduced-motion 生效 |
| 2 | 状态层 | `src/lib/view/workspace.ts`、`stageRail.ts`、`buildSketch.ts`、`planCard.ts` + 单测；`WorkspaceClient` 接入 reducer；抽出 `useRunStream`、`useProbeLoop`、`usePlanEditor` | 2–2.5h | 单测绿；现有 e2e 仍绿（行为等价） |
| 3 | 对话区 | `AgentMessage` 化气泡（头像 / 流式光标 / hover 时间与复制）；`PlanCard` 2.0；`BuildSketch`；`HealCard`；`Composer` 三态按钮 + 建议条；`VersionFilmstrip` 轻改 | 3–3.5h | 构建不出现 raw `<pre>`；计划卡/按钮契约保持；自愈卡出现 |
| 4 | 舞台区 | `StageRail`（首页 LaunchSequence 复用同数据）；`ProbeHud`；`PreviewFrame` 揭晓 / 设备过渡；`PublishMoment` + toast | 2–2.5h | 胶囊展开 / 完成 5s 收起；HUD 真实倒计时；揭晓仅在就绪触发 |
| 5 | 首页 | `LaunchSequence`、灵感种子卡、输入卡流光、`chat-enter` 进入衔接 | 1.5–2h | 提交后无 raw 文本；跳工作台无闪白 |
| 6 | 回归与证据 | 更新 / 新增 e2e、截图归档、PerfConsole 采样、README / 立项文档补链 | 1–1.5h | §8.4 清单全勾；CI 绿 |
| 合计 | | | **11–14h** | 若时间不足，按下方「最小子集」裁剪 |

**4 小时最小惊艳子集**（若排期被压缩，按此保底）：基础层（仅 Starfield + tokens + reduced-motion + AgentAvatar/Core）→ StageRail 胶囊 → BuildSketch 替换 raw `<pre>` → PlanCard 外观升级（保留字段与按钮契约）→ ProbeHud。这 5 项覆盖「最长的等待 + 最核心的卖点」，性价比最高。

### P1 · 增强（已落地 · 2026-12-22）

- ✅ **建议条完整版**：`suggestions.ts` 按上下文生成「快速修改（填充输入框）/ 对比上一版本 / 发布应用」，可整体关闭（`Composer` 建议条；新版本出现自动恢复）。
- ✅ **消息 hover 操作**：用户消息 hover → 时间 / 再编辑（放回输入框）/ 复制；结果卡 hover → 时间 / 复制 / 失败时重试（复用上一次 edit 指令，仅 ready 且非运行中可用）。
- ✅ **Heal 修复 diff 明细**：`HealCard`「查看修复明细」→ `VersionCompareModal`（修复前问题 + v2→v3 行级 LCS diff + 自动滚到第一处差异；与「对比上一版本」共用弹窗）。
- ✅ **发布分享卡 + 复制反馈动画**：发布弹层顶部新增分享卡（缩略 iframe / 标题 / `/p/slug` / 发布模式与版本），复制按钮 ✓ + 绿色 pop 动效 + 卡片 ring 高亮 + toast。
- ✅ **版本胶片 hover 预览浮窗**：portal 浮窗展示该版本缩略 iframe + 类型 / 耗时 / 摘要；移出、滚动、失焦自动关闭（抽屉内关闭浮窗）。
- ✅ **移动端「协作 / 预览」切换 + 版本抽屉**：`lg` 以下顶部 tab 切换单视图（运行中默认协作、就绪默认预览），版本徽标改为底部 sheet 抽屉，Composer 适配 `safe-area-inset-bottom`。
- ✅ **View Transitions API 渐进增强**：`navigateWithTransition`（支持且非 reduced-motion 时包裹路由跳转，失败静默回退 `router.push`）；全局 `::view-transition-old/new(root)` 交叉淡入，reduced-motion 禁用。
- ✅ **计划卡功能行增删 + 蓝图可视化**：功能行逐条输入 / 添加 / 删除（`planFeatureRows / setPlanFeatureRow / addPlanFeatureRow / removePlanFeatureRow` 纯函数）；蓝图改为「页面 / 数据 / 交互」三栏 mini 视图（`BlueprintBoard`）。
- ✅ **AbortSignal 全链路取消**：SSE 流与 2.5s 客户端探测等待均可中断；取消中按钮转圈 + 「正在取消…」toast；取消后 `run/cancelled` → 人话错误卡 + 「已取消本次生成 · 若占用每日额度将自动返还」toast；历史版本保留、状态收敛。

### P2 · 暂缓（后续）

- 产品内 Agent 实况调试浮窗（吸收 `AgentDebugPanel` 的实况 / 轮次 / 网络；先看 PerfConsole + `/debug` 够不够）；
- 声音设计（默认关闭、可开关的极轻反馈音——先不做，避免廉价感）；
- `contentEditable` 内联 token 输入（参考工程的做法，复杂度不划算）；
- localStorage 草稿持久化 / 多会话侧栏（等 v1.2 jobs / 会话能力）；
- 浅色主题、3D 元素、复杂转场。

---

## 10. 2 分钟演示脚本（录屏分镜）

| 时间 | 画面 | 操作 | 必须命中的体验点 |
|---|---|---|---|
| 0:00–0:12 | 首页 | 光标停在流光输入卡上；点「待办清单」灵感种子 | 星尘 / 极光 / 灵感种子 / 5 秒印象 |
| 0:12–0:28 | 首页原地 | 点「生成应用」→ Mike 分诊 → 角色卡弹出 → Emma 计划卡展开 → 进入工作台 | LaunchSequence、Agent 人格、无 raw 代码 |
| 0:28–0:48 | 工作台 | 改标题；按钮变「保存修改并生成」；点批准 | PlanCard 读 / 编 / 批准折叠收据 |
| 0:48–1:15 | 工作台 | StageRail 前进；BuildSketch 骨架块逐一亮起 + 遥测；校验打勾 | BuildSketch、StageRail、诚实遥测 |
| 1:15–1:38 | 预览舞台 | ProbeHud 雷达 2.5s → 自检通过 → v1 揭晓；切手机视图（状态保留）；发一条迭代指令注入错误 → Healer 修复卡 → 复验通过 → v2 揭晓 | ProbeHud / Heal 叙事 / 揭晓 / 设备过渡 |
| 1:38–1:52 | 预览/发布 | 点发布 → 复制链接 → 固定版本 → 发布瞬间微反馈 | PublishMoment、Toast |
| 1:52–2:00 | 收尾 | 快速切版本胶片、`?perf=1` 一闪（FPS / 无长任务）或 `/debug` 链接 | 可信、可观测、性能不回退 |

---

## 11. 风险、取舍与不做清单

| 风险 / 取舍 | 应对 |
|---|---|
| **动效拖慢主链路 / 低端机掉帧** | 只动 transform/opacity；同屏 ≤ 2 循环；`reduced-motion` + 低端设备降级；用 PerfConsole 纳入验收门（§6.5/§8.4） |
| **「酷炫」滑向「花哨」** | §0 六条原则 + 一条硬线：不造假进度、不阻塞 CTA、一屏一个 hero；评审时问「删掉这个动效，用户少知道什么？」 |
| **改版破坏现有 E2E / 可访问性** | 附录 B 文本契约；新元素用 `data-testid` + `data-state`；每完成一步就跑 `pnpm typecheck && pnpm test && pnpm build && pnpm smoke && pnpm e2e` |
| **动画导致测试不稳定** | 断言持久状态而非动画时序；reduced-motion 可在 e2e 中模拟；等待 `data-testid` 出现 / 消失而不是固定 sleep |
| **时间紧** | §9 的 P0 最小子集（4h）先保「StageRail + BuildSketch + PlanCard + ProbeHud」；P1/P2 明确后置，不混入主链路 |
| **跨 origin iframe 无法读取内容** | 预览揭晓只做外框遮罩；不尝试在生成物内部注入动画；性能数据走既有 `perf=1` 探针 |
| **SSR / 水合不一致** | 星尘、`prefers-reduced-motion`、`low-end` 全部在 `useEffect` / `useSyncExternalStore` 读取，首帧输出稳定默认值；portal 沿用 `mounted` 守卫 |
| **参考工程过度借鉴** | 只借模式（胶囊、确认卡、星尘、三态按钮、动效 token、调试台 IA），不搬运其 3D/点数/i18n/会话续传复杂度（其 SSE 续传 / replay 对应 Nucleus v1.2 `jobs`，本期不做） |
| **依赖膨胀** | P0 零新运行时依赖；如未来引入 `motion` 需过 40KB gzip 预算与懒加载 |

**明确不做（v1.0 体验改版范围外）**：新 Agent 角色 / 新工具 / 新事件协议；多文件工程 / Visual Editor / Race；浅色主题；音效；3D / WebGL 场景；服务端渲染生成物；完整会话历史侧栏。

---

## 12. 待评审问题与决议

> 2026-12-22 评审：Q3、Q4、Q5 已定并已落地（见文首「实施状态」）；其余项按草案推荐口径实现，保留为后续可调项。

| # | 问题 | 状态 / 结论 |
|---|---|---|
| 1 | **E2E 文本保持不变**是否同意？ | 已按推荐落地（2026-12-22）：趣味文案放辅助行，E2E 文本契约保持不变 |
| 2 | Agent 人格化尺度 | 已按推荐落地（2026-12-22）：角色色 + 图标 + 微文案 + Nucleus Core，无夸张卡通形象 |
| 3 | P0 **不引入 framer-motion / motion**、CSS + WAAPI + Canvas 自研？ | **已定（2026-12-22）**：采纳；触发重新评估的条件见 §6.4 |
| 4 | 发布瞬间的**轻量粒子微反馈**？ | **已定（2026-12-22）**：采纳「轻量一次性」方案（见下方 Q4 细则） |
| 5 | 首页提交后**原地 LaunchSequence** 再进入工作台？ | **已定（2026-12-22）**：采纳；review 在 `plan_draft` 后进入工作台，fast 在 `probe_request` 后进入；首页不展示 raw delta（见 §4.9） |
| 6 | 移动端是否改为「协作 / 预览」双视图（P1）？ | **已落地（2026-12-22）**：双视图切换 + 版本抽屉 + safe-area |
| 7 | 版本胶片保留左侧 248px（可折叠）还是移到顶部下拉？ | 已保留左侧 248px（2026-12-22）；折叠未做，保留为后续可调 |
| 8 | 计划卡 P0 保持字段直接可见、P1 再做功能行增删 / 蓝图可视化？ | **已落地（2026-12-22）**：字段直显 + 功能行增删 + 蓝图三栏 mini 图 |
| 9 | BuildSketch 外是否保留「查看原始输出」入口？ | 已按推荐落地（2026-12-22）：保留 disclosure，默认收起 |
| 10 | `PerfConsole` 的「实况」视图（P2）进本轮还是后续？ | 后续（P2）；先使用现有 `PerfConsole` + `/debug` |

### Q4 细则 · 轻量一次性粒子微反馈（已定 · 2026-12-22 采纳）

**结论**：要做，但只当「锦上添花」，成功反馈的主体仍是稳定的 UI 变化（✓ 变形 + toast + popover 状态行）。

| 维度 | 规则 |
|---|---|
| 触发 | 本次会话内**首次发布成功**，或发布模式切换（`latest ↔ pinned`）成功；每次成功只播一次；复制链接、重复打开 popover、失败重试不触发 |
| 落点与时长 | 从触发按钮中心爆发（`getBoundingClientRect` 取坐标）；`position: fixed` 覆盖层 `pointer-events: none`，不参与布局（CLS = 0）；全程 600ms |
| 粒子 | 12–16 颗；品牌色（`#8b6cff` / `#22d3ee` / 少量白）为主；向外 40–64px；`scale 1 → 0.2`、`opacity 1 → 0`；缓动 `cubic-bezier(0.22, 1, 0.36, 1)`；WAAPI `element.animate()`，结束自动移除 |
| 降级 | `prefers-reduced-motion: reduce` 不渲染；低端设备（核心 < 4 或内存 < 4GB）不渲染；标签页隐藏不触发；组件卸载 / 再次触发时 cancel 旧动画 |
| 必配的稳定反馈 | 复制按钮 ✓ 变形 + toast `发布链接已就绪，分享给任何人吧~` + popover 版本状态行更新——即使粒子被降级，体验完整、可访问 |
| 明确不做 | 全屏彩带、音效、连续粒子雨、每次复制都放 |
| 成本 | `motion/SparkBurst.tsx` 约 60 行，零新增依赖 |

> 当前已定方案即上表「轻量一次性粒子」。备选记录（仅当后续评审觉得粒子过多时启用）：退到无粒子版——仅按钮外圈 1px 光环扩散 420ms，触发与降级规则相同。

---

## 13. 与立项文档的合并建议

评审通过后，建议对 [nucleus-v1.0-立项文档.md](nucleus-v1.0-立项文档.md) 做**只增不改**的合并：

| 立项文档位置 | 合并内容 |
|---|---|
| 头部「状态图例」旁 | 「产品体验与前端架构两维由本期补充，本稿先略」→ 链接到本文（保留原文或更新为「已补充，见 …」） |
| 「五维映射」表 · 产品体验 / 前端架构两行 | 文档位置改为本文；证据列填：`docs/screenshots` / `.screenshots/ux-*.png`、`pnpm e2e` 新增用例、2 分钟录屏 |
| §5 关键设计 之后（新增一节） | 新增「产品体验与前端架构」摘要：§0 体验原则 + §2 五幕 + §4 组件清单 + §5 状态/事件映射 + §6 目录与性能预算；详版链到本文 |
| §7 验收 DoD | 增加「体验 DoD」：§8.4 清单 + §6.5 性能预算 |
| §9 后续路线 | P1 / P2 项并入 v1.x（移动端双视图、Agent 实况浮窗、View Transitions 等） |
| 附录 / 证据链接 | 本文链接、UX 截图目录、演示录屏、PerfConsole 采样记录 |

---

## 附录 A：参考工程坐标（snapmaker-lab-web）

> 均位于 `D:\Workspace\web\snapmaker-lab-web`；只借模式，不复制其业务复杂度。

| 参考文件 / 文档 | 可借鉴点 | Nucleus 落点 |
|---|---|---|
| `apps/lab-web/src/components/ai3d/agent-v2/AgentPrinthead.tsx` | 思考态专属品牌图标：12 片扇叶 `0.8s linear` 旋转，非通用 spinner | `AgentCore` / Agent 思考态 |
| `.../agent-v2/sections/composer.tsx` | 浮层输入卡、focus 提亮、内联参考图 / 风格 token、底部参数行、三态发送按钮、上传占位芯片 | `Composer 2.0`（保留 textarea，不搬 contentEditable） |
| `.../agent-v2/sections/bubble.tsx` | 流式光标、hover 出现的时间 / 复制 / 反馈、选项浮层脱离气泡、引导词持久保留、AgentAvatar | `AgentMessage`、建议条、PlanCard |
| `.../agent-v2/sections/actionCards.tsx` | 可折叠确认卡（标题 + 收起 + 单选 + 内联编辑 + 点数 + 取消 / 确认）、按模型分组的 ChoiceRow | `PlanCard` / `HealCard` 的确认与折叠语言 |
| `.../agent-v2/StepsPanel.tsx` | 286×44 胶囊、状态图标（转圈 / 时钟 / 勾 / 叉 / 跳过）、右侧 `done/total`、展开时间线、完成 5s 自动关闭 | `StageRail`（含 5s 自动收起与关闭按钮） |
| `.../agent-v2/sections/modelStage.tsx` | 舞台浮层信息、工具栏胶囊、加载 / 失败重试留在画布内、案例空态、进度胶囊生命周期 | `PreviewFrame`、空态、失败态 |
| `.../agent-v2/StageExamples.tsx` | 案例卡 stagger 入场、hover 缩放 / 遮罩文案、分页「看看其他」 | 首页灵感种子（P1 可加图） |
| `.../agent-v2/lib/useAgentEvents.ts`、`useAgentTurnStream.ts`、`useSessionRestore.ts`、`sseResumePolicy.ts`、`lib/sseStreamTransport.ts` | 事件归约与分发、流生命周期、恢复 / 回放、去重与重连状态机（纯模块可测） | `workspaceReducer`、`useRunStream`、`useProbeLoop`；断线续传留 v1.2 |
| `.../agent-v2/AgentDebugPanel.tsx`、`debugStore.ts`、`debugTimeline.ts`、`debugIncident.ts` | 实况 / 轮次 / 网络三 Tab、右侧 dock + 浮窗、事故包、事件环缓冲 | 现有 `PerfConsole`（性能 + 事件）与 `/debug`；P2 实况视图 |
| `.../agent-v2/handoff.ts` + `apps/lab-web/src/app/globals.css`（`chat-enter` / `home-enter` / `thinking-text-shimmer` / `border-spin` / View Transitions / reduced-motion） | 首页 → 工作台交接草稿、入场曲线 `cubic-bezier(0.22,1,0.36,1)`、流光边框、思考文字扫光、全局降级 | `globals.css` 动效层、首页 → 工作台衔接 |
| `packages/ui/src/components/particles/stardust-field.tsx` | 2D Canvas 星尘：深度分层 / 视差 / 呼吸闪烁 / DPR≤2 / reduced-motion 单帧 / 隐藏暂停 | `motion/Starfield.tsx` |
| `docs/ai3d-generation-particle-intro.md` | 粒子预算（8k 桌面 / 3k 移动、内存 <1MB、CPU <0.3ms/帧、主线程一次性 <30ms）、降级矩阵、埋点与验收 | §3.3 / §6.5 动效预算与降级；预览揭晓（不读生成物内容，仅外框） |
| `apps/lab-web/src/components/ai3d/SendButton.tsx`、`GeneratingBadge.tsx` | idle / loading / terminate 三态与 20% 底旋环；生成中胶囊（旋转图标 + 文案 + 毛玻璃） | `Composer` 发送键、`BuildSketch` / `StageRail` 徽标 |
| `.../agent-v2/agentCopy.ts`、`agentUiCopy.ts`、`docs/ai3d-agent-frontend-copy-classification.md` | 文案集中管理、i18n 键、状态 / 动作 / 提示分层 | `src/lib/view/copy.ts`（中文先行，键结构预留 i18n） |

---

## 附录 B：E2E 文本与选择器契约清单

> 来自〔现有〕`scripts/e2e.mjs`。体验改版**不得破坏**下列契约，除非同步修改脚本并更新本文档：

| 位置 | 契约 | 改版注意 |
|---|---|---|
| 首页 | `h1` 文案含「把一句话」；按钮可访问名 `待办清单` 等示例；按钮 `/生成应用/`；首个 `textarea` 为输入框 | 灵感种子卡与流光输入卡保留语义与名称；不要改 `h1` 主文案 |
| 计划审批 | 页面出现 `待你确认`；`input[aria-label="计划标题"]` 可直接填写；编辑后按钮名 `保存修改并生成` | 计划卡在 `awaiting_approval` 默认展开可编辑；按钮文案切换逻辑保留 |
| 工作台头部 | `header:has-text("已保存")`；`header:has-text("1 个版本")` / `3 个版本` | 状态徽标文字与版本数展示不变 |
| 预览 iframe | iframe src 含 `/api/versions/` 且 `bridge=0`；桌面 / 手机视图切换后 iframe 不重挂载 | 设备切换保持同一 iframe key；继续使用 `versionRawUrl(..., { bridge: false })` |
| 对话 / Composer | `textarea.last()` 为工作台 Composer；placeholder 含「继续描述修改」；可发迭代指令 | Composer 必须是工作台 DOM 中最后一个 textarea |
| 版本胶片 | `aside button` 且文本含 `v1`；点击历史版本后出现 `恢复此版本` 按钮 | 侧栏保持 `<aside>` 与版本卡按钮结构 |
| 发布 | 按钮 `发布`；`input[readonly]` 为分享链接；按钮 `/固定版本/` | 发布 popover 内这两个元素保留 |
| 源码 | 按钮 `title="查看源码"` | 工具栏图标按钮保留 title |
| 全局 | 手机视口 390px 无横向溢出；无 console error / pageerror / hydration 警告 | 所有新动画 / portal / 客户端检测须通过此门 |

**新增建议**：给新元素加稳定 `data-testid`：`stage-rail`、`plan-card`、`build-sketch`、`probe-hud`、`heal-card`、`preview-reveal`、`toast-viewport`、`launch-sequence`，并暴露 `data-state`（如 `building / verifying / ready`）供测试与调试台读取。
