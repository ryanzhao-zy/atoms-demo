# ADR-006：服务端沙箱运行验收（后端执行产物并留证）

| 项 | 内容 |
|---|---|
| 状态 | 已定（v1.0 落地浏览器级；容器级留 v1.2） |
| 日期 | 2026-12-24 |
| 关联 | [ADR-002 契约](ADR-002-agent-progressive-delivery-contracts.md) · [ADR-003 基础设施](ADR-003-infrastructure-hardening.md) · [Agent 架构](../05-agent-architecture.md) · [立项文档](../04-立项文档.md) |

## 1. 背景与结论

此前「产物到底能不能跑」的唯一运行时证据来自**用户浏览器里的隐藏 iframe 自检**（`probe_request` → `POST /probe`）。后端从未执行过生成代码，因此：

- 验收结论不可服务端复现，事后无法审计（只有客户端「说了什么」的 `runs` 记录）；
- 客户端不上报就没有结论，兜底只有 reaper 的 `staleRunTimeoutMs → error(INTERRUPTED)`，声明的 `probeWaitTimeoutMs` / `PROBE_TIMEOUT` 并未接线；
- iframe `sandbox` 保护的是宿主页面，不是平台侧的执行隔离：没有超时、资源、网络 egress 约束与产物扫描。

**结论**：引入 `src/lib/sandbox/` 作为**服务端验收层**——由后端独立执行产物、采集证据、给出可门禁的结论；浏览器自检降级为补充信号。v1.0 落地**浏览器级**隔离（headless Chromium + 全量请求拦截 + 超时保护 + 证据摘要），容器级真隔离（无网络 / 只读 / cgroup 限额）留给 v1.2 的托管运行时阶段，因为它需要一个能跑容器的执行环境，而当前线上是免费 Serverless 实例。

## 2. 架构

```
Alex 产出 → validateArtifactStatic（服务端，静态）→ addVersion 候选
        → serverVerifyCandidate（服务端沙箱，本 ADR）
             ├─ 写 versions.verify_json（结论 + 证据摘要）
             ├─ 写 runs(kind='verify')（trace / /admin 可见）
             └─ SSE verify{stage:'server'}
        → 权威失败：error(VALIDATION_FAILED) 收敛（可用 /retry 一键重试）
        → 其它情况：继续 probe_request（客户端 iframe 自检 = 补充信号）
```

### 2.1 引擎档位

| 档位 | 隔离手段 | 是否权威 | 用途 |
|---|---|---|---|
| `playwright` | headless Chrome/Edge；每个视口全新 context（无 cookie / 无持久化）；`page.route` 拦截全部非 `data:`/`blob:`/`about:` 请求并记录为出站违规；产物只经 `setContent` 注入内存文档，不落盘；总超时硬保护；截图仅存 SHA-1 摘要 | ✅ | 本机开发、自托管 worker、CI |
| `mock` | 无浏览器的确定性静态推断（外链、缺 body/script、`while(true)` 特征） | ❌ 恒不权威 | 默认档：保证单测 / CI / 免费实例不被浏览器启动拖慢或卡死 |
| `off` | 不执行 | ❌ | 显式关闭，结论标 `verifiedBy='none'` |

**关键原则：降级必须可见。** 只有 `engine='playwright'` 且无降级的结论 `authoritative=true`；mock/off 一律打标，UI 徽标写「未后端验收」，绝不冒充「已验收」。

### 2.2 判定口径（纯函数 `sandbox/report.ts`，可单测）

| code | severity | 触发条件 |
|---|---|---|
| `SANDBOX_LOAD_FAILED` | blocker | 文档未完成加载或整体超时 |
| `SANDBOX_PAGE_ERROR` | blocker | 未捕获异常（pageerror） |
| `EGRESS_ATTEMPT` | blocker | 尝试加载被拦截的外部资源 |
| `LAYOUT_OVERFLOW` | blocker | `scrollWidth > 视口宽 + 2px` |
| `NO_INTERACTION_EFFECT` | blocker / warning | 试过 ≥2 个控件而 DOM 无任何变化为 blocker；只试过 1 个或未能点击为 warning |
| `SANDBOX_BLANK_PAGE` | blocker | 渲染正文 < 24 字符（仅真执行时判定） |
| `SANDBOX_HANG` | blocker / warning | 长任务最长 ≥2000ms 视为疑似死循环；≥200ms 为 warning |
| `SANDBOX_CONSOLE_ERROR` | warning | 控制台报错（忽略 `ResizeObserver loop` 噪音） |

`mock` 引擎跳过所有依赖真实 DOM 的判定（点击反馈、渲染文本长度），避免静态推断误杀。

### 2.3 状态机与契约增量（全部为加法）

- `RunKind` += `verify`；`ErrorCode` += `VERIFY_REQUIRED`（409）；`SSEEvent.verify.stage` += `'server'`；`heal.trigger` += `'server'`（预留）。
- `versions` += `verify_json TEXT`（迁移 `006_server_verify`，SQLite 与 Postgres 同构 + 共享契约测试覆盖写入 / 回读 / 清空）。
- 视图层 `flow` += `verifyServer`，**不复用** `verifyProbe`，避免后端结论伪装成客户端自检完成。
- 发布门禁：`SANDBOX_STRICT=1` 时 `/publish` 要求目标版本存在 `authoritative && ok` 的验收记录，否则 `409 VERIFY_REQUIRED`。默认关闭，保证演示与既有链路不受影响。

## 3. 配置

```
SANDBOX_VERIFY=1              # 关闭整体验收
SANDBOX_DRIVER=mock|auto|playwright|off   # 默认 mock
SANDBOX_TIMEOUT_MS=12000      # 单次验收总超时
SANDBOX_SETTLE_MS=900         # 页面稳定等待
SANDBOX_VIEWPORTS=390x844,1280x900
SANDBOX_MAX_CLICKS=3          # 交互有效性抽测点击数
SANDBOX_STRICT=0              # 1 = 发布必须服务端权威验收通过
```

## 4. 不采用 / 未做的事

| 方案 | 不采用原因 |
|---|---|
| 直接把客户端自检当验收 | 就是本次要解决的现状：不可复现、不可审计、可被跳过 |
| v1.0 就上容器 / gVisor 沙箱 | 需要常驻可跑容器的执行环境；线上是 Render 免费实例（无 Chromium、不能起容器），本地无 Docker。先把抽象层与语义建好，驱动可插拔 |
| 服务端验收失败即自动自愈 | 会与客户端探测的自愈叠加（每版本 ≤1 次的熔断要跨两条路径协调），且真机失败率低；v1 先用 `error + /retry` 收敛，自愈联动留 v1.1 |
| 用 LLM 评审判视觉质量 | 违反「质量判定只用确定性信号」，不可复现；留给 Race 阶段的可选 Judge |
| 存储截图原图 | 免费实例无持久磁盘、体积大；只存 SHA-1 摘要 + 字节数作为证据指纹 |

## 5. 边界与后续

- **本层是浏览器级隔离**，不是内核级：`--no-sandbox`（CI 必需）会进一步削弱隔离，已在 `evidence.runtime` 中留痕；产物若含恶意代码，防护依赖 Chromium 自身沙箱 + 请求拦截 + 超时，**不应视为生产级多租户安全边界**。
- v1.2 计划：`docker` 驱动（`--network=none --read-only --memory --cpus --pids-limit --cap-drop ALL --security-opt no-new-privileges --user`）+ 自托管 worker 服务；把 `verify` 提升为独立 job 类型以支持排队与重试；验收失败自动进入自愈并跨路径统一预算。
- 验证记录见 [黄金集与验证](../06-golden-test-cases.md)：`src/lib/sandbox/sandbox.test.ts`（8 项判定与降级语义）、`store.test.ts` 双驱动 `verify_json` 契约、`view/workspace.test.ts` 的 `verify(stage=server)` 归约、orchestrator 的 `kind='verify'` 落库。
