# Nucleus 文档索引

按下面的顺序看最快。时间有限时，先看 **01 → 02**，再看 **04** 里的「关键取舍」与「常见问题」。上线前检查与性能专项见 [09 上线收尾与性能专项](09-上线收尾与性能专项.md)，低内存崩溃实测记录见 [10 低内存崩溃复现](10-低内存崩溃复现.md)。

## 推荐阅读顺序

| 顺序 | 文档 | 看什么 | 约耗时 |
|---|---|---|---|
| 01 | [简要说明](01-简要说明.md) | 定位、取舍、当前状态与验证结果 | 3 分钟 |
| 02 | [设计思路](02-设计思路.md) | 问题判断、约束如何影响方案、为什么这样设计 | 5 分钟 |
| 03 | [产品体验与前端架构设计](03-产品体验与前端架构设计.md) | 用户旅程、组件约定、前端分层与降级 | 6 分钟 |
| 04 | [立项文档](04-立项文档.md) | 目标与范围、状态机、数据模型、验收、取舍与常见问题 | 12 分钟 |
| 05 | [Agent 架构](05-agent-architecture.md) | 系统结构、角色与工具、主链路时序、可靠性边界 | 8 分钟 |
| 06 | [黄金集与验证](06-golden-test-cases.md) | 测试分层、门禁与最近运行证据 | 5 分钟 |
| 07 | [Atoms 产品调研](07-atoms-product-research.md) | Atoms 的产品、角色、机制与计费（背景） | 5 分钟 |
| 08 | [Atoms 竞品调研](08-atoms-competitive-research.md) | 竞争格局、定价对照与对 Nucleus 的启示（背景） | 4 分钟 |

## 结合代码 / 按需查阅

| 文档 | 内容 |
|---|---|
| [上线收尾与性能专项](09-上线收尾与性能专项.md) | 上线配置收尾、核心接口压测、Web 端性能验收与总清单 |
| [低内存崩溃复现](10-低内存崩溃复现.md) | 两层低内存模拟（V8 逻辑上限 / renderer OOM 强杀）、PerfConsole 实测取证与工具盲区、证据归档 |
| [ADR-001 设计模式](adr/ADR-001-agent-design-pattern.md) | 为什么选受约束的多 Agent，以及不采用的方案 |
| [ADR-002 契约冻结](adr/ADR-002-agent-progressive-delivery-contracts.md) | Agent / 工具 / 产物 / SSE / 状态机 / 错误码 / 存储契约 |
| [ADR-003 基础设施](adr/ADR-003-infrastructure-hardening.md) | 队列与 worker、SSE 续传、DB 限流、APM、缓存与读副本 |
| [ADR-004 商业化 Phase 1](adr/ADR-004-credits-billing.md) | 积分钱包 / 账本 / hold→settle/refund / Mock 充值 |
| [ADR-005 埋点](adr/ADR-005-analytics.md) | 只统计 5 类消费 token 动作的服务端 PV / UV（今日 / 近 7 天 / 累计） |
| [评测基线报告](eval/report-2026-12-21-live-baseline.md) · [调优复测](eval/report-2026-12-21-live-tuned.md) | 真实模型 10 条 prompts 的基线数据与调优对比 |
| [screenshots/](screenshots/) | 首页 / 工作台 / 运维台 / 调试工具台 / 发布页截图 |
| [diagrams/](diagrams/) | 文档内的 SVG 示意图（流程、状态机、架构、时序与计费流程） |
