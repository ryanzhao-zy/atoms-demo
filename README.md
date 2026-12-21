# Nucleus — Atoms 风格 AI 应用生成工坊

> 输入一句需求 → 多 Agent 流水线（规划 → 构建 → 自检修复）→ 实时流式生成完整可交互的网页应用 → 对话迭代、版本回滚、一键发布分享。
>
> 这是一个 Atoms 风格的「AI 应用生成」Demo：生成的产物不是截图或伪代码，而是**可直接运行、可交互、数据可持久化、可下载、可回滚、可发布**的单文件网页应用。

- 在线 Demo：`待部署后补充`
- 本地跑通：见下方「快速开始」

---

## 1. 已实现功能

| 模块 | 说明 |
|---|---|
| **首页** | 需求输入框（⌘/Ctrl+Enter 提交）、5 个灵感示例 chip、「我的项目」（匿名 cookie 归属）、**灵感示例 Gallery**（用真实 iframe 作为卡片缩略预览） |
| **流式生成** | `POST /api/projects` 返回 SSE：`project → stage → plan → delta → version → done`。Planner（Emma）产出结构化方案 JSON → Builder（Alex）流式输出完整 HTML，首页/工作台实时可见阶段、流式代码与耗时 |
| **预览沙箱** | iframe `sandbox` + **第二 origin**（本地 `localhost ↔ 127.0.0.1` 自动互换，线上由 `NEXT_PUBLIC_PREVIEW_ORIGIN` 指定）：生成的应用可用原生 `localStorage`，但访问不到宿主 DOM / Cookie。支持桌面 / 手机视口切换、刷新、新窗口打开 |
| **对话迭代** | 基于当前版本 HTML + 修改指令 → 生成新版本（完整保留旧版本），带快捷指令 chips |
| **版本时间线** | 左侧时间线展示 初始生成 / 迭代修改 / 自动修复；可预览任意历史版本并「恢复为当前版本」（不删除历史） |
| **自愈闭环（亮点）** | 注入到每个预览文档的 bridge 脚本捕获 `error` / `unhandledrejection` → `postMessage` → 宿主自动调用修复 Agent → 生成 heal 版本并提示。**只修复当前版本、每个版本最多 1 次**（熔断防死循环）；修复版本本身不再自动修复 |
| **发布** | 每个项目有不可猜测的 10 位 slug，`/p/[slug]` 公开可访问（无需登录），始终指向当前版本 |
| **源码** | 查看当前预览版本的完整 HTML、复制、下载 `.html` 文件 |
| **成本 / 耗时可见** | 每个版本记录耗时、prompt/completion tokens、模型，并展示在时间线与对话卡片上 |
| **防护** | 匿名 httpOnly owner cookie、输入校验（长度/类型）、每 IP 每小时限流、全站每日生成上限、`max_tokens` 上限、LLM 错误中文映射、可中途停止生成、重复自愈熔断 |
| **存储** | 统一 `Store` 接口 + 两套实现：**SQLite**（本地/单机，`node:sqlite`）与 **PostgreSQL**（云端/容器，`pg` 连接池）。设置 `DATABASE_URL` 即切 Postgres，首次请求自动建表（`CREATE TABLE IF NOT EXISTS`） |
| **LLM 接入** | OpenAI 兼容协议，`LLM_BASE_URL / LLM_API_KEY / LLM_MODEL` 全走 env，一行切换 DeepSeek / 阿里云百炼（Qwen）/ 硅基流动 / 任意兼容端点。**未填 Key 时自动进入 Mock 模式**（输出与真实模型同构的 JSON / ```` ```html ```` 围栏文本，跑完整条流水线）。支持 `LLM_THINKING`（DeepSeek V4）、`LLM_ENABLE_THINKING`（百炼 Qwen）思考开关、`finish_reason=length` 截断检测、不识别扩展字段的端点自动降级重试 |
| **可观测** | `GET /api/health`：数据库连通性 + 当前存储类型（`sqlite`/`postgres`）+ LLM 模式 + 延迟，供部署平台健康检查 |

### 未做 / 已知限制

- 无注册登录、多租户、协作（题目明确无需注册；匿名 cookie 只区分「我的项目」）。
- 生成物限定为**单文件前端应用**（HTML+CSS+JS + localStorage）：不生成后端 / 数据库 / 支付，不在服务端执行多文件工程。
- 限流为**进程内内存**实现：单实例足够；多实例 / Serverless 横向扩展时各实例独立计数，应换成 DB 或 Redis 计数（见 Roadmap）。
- 进行中的生成不支持断点续传：刷新页面会丢失当前流（后台会继续跑完，可刷新后看到结果）。
- 自动建表适合 Demo / 小规模；正式生产建议引入显式 migration 工具（drizzle-kit / node-pg-migrate）管理 schema 版本。
- Mock 模式是确定性模板（清单应用 + 固定修改规则，含「注入 bug / 暗色」等模拟指令），仅用于无 Key 时验证全流程，不代表真实模型能力。

---

## 2. 快速开始

要求：Node ≥ 24、pnpm 9。

```bash
pnpm install
# .env.local 已带默认值；LLM_API_KEY 留空即 Mock 模式
pnpm dev                      # http://localhost:3000
```

接入真实模型，编辑 `.env.local`（不会提交到 git）。重启 dev server 即生效（首页右上角徽标会从 `Mock 演示模式` 变为 `Live · 模型名`）。

**阿里云百炼 + Qwen（实测通过，推荐）**：

```ini
LLM_PROVIDER=openai
LLM_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
LLM_API_KEY=sk-...              # 自己的百炼 Key
LLM_MODEL=qwen3.8-flash         # 更强可试 qwen3.8-max / qwen3.7-plus；更快可试 qwen3-coder-flash
LLM_ENABLE_THINKING=false       # Qwen3.x 默认开思考，生成长 HTML 延迟明显；关掉约 40–55s 出完整应用
LLM_MAX_OUTPUT_TOKENS=16384     # 单文件应用约 3k–8k tokens，留足余量避免截断
```

**DeepSeek 直连**：

```ini
LLM_PROVIDER=
LLM_BASE_URL=https://api.deepseek.com
LLM_API_KEY=sk-...
LLM_MODEL=deepseek-v4-flash     # 或 deepseek-v4-pro（质量更高、更慢更贵）
LLM_THINKING=disabled           # DeepSeek V4 默认开思考；追求低延迟可关，留空用模型默认
```

其他兼容端点同理：硅基流动 `https://api.siliconflow.cn/v1` 等。端点不认识的扩展字段（`stream_options` / `thinking` / `enable_thinking`）触发 400 时会自动降级为最小请求体重试一次。

### 可用命令

| 命令 | 作用 |
|---|---|
| `pnpm dev` / `pnpm build && pnpm start` | 本地开发 / 生产构建运行（端口 3000） |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm test` | 22 个单元测试（Node 内置 test runner 直接跑 `.ts`；含 SQLite 与 PostgreSQL 同一份仓储契约） |
| `pnpm smoke` | 14 项 HTTP 端到端冒烟（需服务已启动；根据 `/api/health` 自动区分 mock / live / sqlite / postgres） |
| `pnpm e2e` | 11 项浏览器端到端验证（Playwright Core + 本机 Chrome/Edge，截图输出到 `.screenshots/`；mock 模式） |
| `pnpm check:live` | 真实模型自检（加 `--edit` 同时测迭代；输出各阶段耗时、首 token 延迟、tokens、产物质量项） |
| `pnpm seed` | 生成 Gallery 种子项目（走真实流水线，可加 `--force`） |
| `pnpm pg:test-server` | 本地起一个 PGlite（WASM 版真实 Postgres 引擎）的 TCP 服务（5433），用于不装 Docker 验证 Postgres 驱动链路 |
| `pnpm fake:openai` | 本地假 OpenAI 兼容流式服务（4010），用于无 Key 验证 live HTTP 链路（含 400 降级重试） |

---

## 3. 部署

### 方案 A：Vercel + Neon（Serverless，推荐用于交作业的在线 Demo）

1. 在 [Neon](https://neon.tech) 建库（免费额度足够），复制 **pooled（带 `-pooler`）连接串**。
2. 在 Vercel 导入本 GitHub 仓库（Framework 自动识别 Next.js）。
3. 配置环境变量（Production / Preview 都配）：

   | 变量 | 示例 | 说明 |
   |---|---|---|
   | `DATABASE_URL` | `postgresql://...-pooler.../neondb?sslmode=require` | Neon pooled 连接串（自动识别 `sslmode`） |
   | `LLM_API_KEY` | `sk-...` | 自己的 Key（**不要**用任何临时/借用凭据） |
   | `LLM_BASE_URL` | `https://api.deepseek.com` | OpenAI 兼容端点 |
   | `LLM_MODEL` | `deepseek-v4-flash` | 当前可用模型 ID |
   | `NEXT_PUBLIC_PREVIEW_ORIGIN` | `https://<项目名>.vercel.app` | **第二 origin**（见下） |
   | `PG_POOL_MAX` | `2` | Serverless 连接池上限 |
   | `ALLOW_SEED` | `1` | 种子完成后可删除/改 0 |
   | `RATE_LIMIT_GLOBAL_DAILY` | `300` | 防止公开链接被刷爆额度 |

   > `NEXT_PUBLIC_PREVIEW_ORIGIN` 会在构建期内联进客户端 bundle：**改完必须 Redeploy**。
   > 若主站用 Vercel 默认域名 `xxx.vercel.app`，请先绑一个自定义域名（或反之），拿「另一个域名」填这里——主站与预览 iframe 必须不同源。两个域名指向同一部署即可，数据共享同一份 Postgres。
4. 部署后访问 `https://<域名>/api/health`，确认 `{"ok":true,"db":"postgres","llm":{"mode":"live",...}}`。
5. 生成 Gallery：本地 `DATABASE_URL=<同一个 Neon 连接串> ALLOW_SEED=1 pnpm seed`（直接写同一个库），或部署后对线上跑 `BASE_URL=https://<域名> node scripts/seed.mjs`。

说明：所有生成类 Route Handler 导出 `maxDuration = 300`（Vercel Hobby + Fluid Compute 上限 300s），全程 SSE 流式保活；Hobby 计划仅限个人非商业用途，正好匹配笔试 Demo。

### 方案 B：Docker / 自托管（应用 + Postgres 或 SQLite 卷）

```bash
# 一键起 app + postgres（首次请求自动建表）
LLM_API_KEY=sk-... NEXT_PUBLIC_PREVIEW_ORIGIN=https://preview.example.com docker compose up -d --build
# 打开 http://<server>:3000/api/health 检查

# 或只用 SQLite（挂持久卷，不依赖数据库服务）
docker build -t nucleus --build-arg NEXT_PUBLIC_PREVIEW_ORIGIN=https://preview.example.com .
docker run -d -p 3000:3000 -v nucleus-data:/app/data -e LLM_API_KEY=sk-... -e LLM_BASE_URL=https://api.deepseek.com -e LLM_MODEL=deepseek-v4-flash nucleus
```

- 镜像：多阶段构建，运行阶段为 Next.js standalone（`node server.js`，Node 24 alpine），只带 `pg` 等最小依赖。
- `NEXT_PUBLIC_PREVIEW_ORIGIN` 是构建期 build arg；服务端变量（`DATABASE_URL`、`LLM_*` 等）是运行期环境变量。
- 自托管时「第二 origin」可以用同服务器的第二个域名/子域名（如 `preview.example.com`），或另一端口映射（如 `http://<ip>:3001` 指向同一容器）。
- 没配 `NEXT_PUBLIC_PREVIEW_ORIGIN` 且不是 localhost 时，预览 iframe 会退化为同源（应用仍可用，但隔离性变弱）——线上务必配置。

### 部署检查清单

- [ ] `GET /api/health` 返回 `ok:true`，`db` 与 `llm.mode` 符合预期
- [ ] 手机流量 + 无痕窗口打开首页 → 生成 → 预览可交互 → 发布页可打开
- [ ] `/api/versions/:id/raw?bridge=0` 无 `data-atoms-bridge`
- [ ] 仓库与构建日志中没有任何密钥；`.env.local` 未被提交
- [ ] `RATE_LIMIT_GLOBAL_DAILY`、`LLM_MAX_OUTPUT_TOKENS` 已设置

---

## 4. 架构

```
┌──────────────────────────── Next.js 16 App Router (React 19 + Tailwind v4) ────────────────────────────┐
│  /                     /project/[id]                                    /p/[slug]                       │
│  HomeClient            WorkspaceClient（三栏工作台）                     PublishedView                   │
│  输入·示例·Gallery      时间线 │ 对话/流式输出 │ iframe 预览+工具栏        全屏发布页                      │
└───────────────┬────────────────────────────────────────────────────────────────────────────────────────┘
                │ fetch + POST SSE（ReadableStream 解析 `data: {json}\n\n`）
┌───────────────▼──────────────────────── Route Handlers（Node runtime）──────────────────────────────────┐
│ POST /api/projects              GET /api/projects           GET/DELETE /api/projects/:id               │
│ POST /api/projects/:id/messages POST /api/projects/:id/heal POST /api/projects/:id/rollback            │
│ GET  /api/versions/:id/raw?bridge=1|0        GET /api/health                                           │
│                                                                                                        │
│ lib/llm        getProvider() → openai-compatible | mock；prompts.ts 四套系统提示词                         │
│ lib/pipeline   runInitialGeneration / runEdit / runHeal（阶段编排 → 抽取校验 → 入库 → 发事件）             │
│ lib/html       extractHtml / normalizeDocument / isUsableApp / injectBridge                            │
│ lib/bridge     注入 iframe 的错误捕获脚本（ES5，postMessage 给宿主）                                       │
│ lib/rate-limit / owner / slug / sse                                                                    │
│ lib/store      getStore() → sqlite（node:sqlite）| postgres（pg Pool）  —— 统一异步 Store 接口            │
└───────────────┬───────────────────────────────────────────────┬────────────────────────────────────────┘
                │ DATABASE_URL 存在 → Postgres                  │ OpenAI-compatible /v1/chat/completions (stream)
        ┌───────▼────────┐  否则 → SQLite 文件（data/app.db）     ┌───────▼────────┐
        │ Neon / 自建 PG │                                      │  LLM Provider  │
        └────────────────┘                                      └────────────────┘
```

### 存储层（`src/lib/store/`）

- `types.ts`：`Store` 接口（全部异步）—— 业务层（pipeline / routes / pages）只依赖它，不感知底层数据库
- `sqlite.ts`：`node:sqlite` 实现（本地零依赖；WAL、进程级单例）
- `pg.ts`：PostgreSQL 实现（`$n` 占位符；BIGINT 时间戳统一 `Number()`；版本号用单条 `INSERT … SELECT COALESCE(MAX(number),0)+1` 原子计算；首次使用自动建表）
- `index.ts`：`getStore()` 按 `DATABASE_URL`/`POSTGRES_URL` 选择驱动并缓存单例；`pg.Pool` 连接池（`PG_POOL_MAX`、`allowExitOnIdle`、空闲错误不崩进程）
- `store.test.ts`：**同一份契约测试**同时跑 SQLite 与 Postgres（用 `@electric-sql/pglite` 在进程内跑真实 Postgres 引擎）

### 数据模型

- `projects`：id, slug, owner, is_seed, title, initial_prompt, status(`generating|ready|error`), current_version_id, created_at, updated_at
- `messages`：id, project_id, role(`user|assistant`), kind(`prompt|edit|heal|plan|result`), content, version_id, created_at
- `versions`：id, project_id, number, kind(`initial|edit|heal`), **html 全量快照**, summary, plan_json, model, prompt_tokens, completion_tokens, duration_ms, parent_id, created_at（`UNIQUE(project_id, number)`）

### SSE 事件协议（`src/lib/types.ts`）

```
project  { project: { id, slug, title } }         创建即返回 id/slug
stage    { agent, status: start|done, label }      planner / builder / editor / healer
delta    { agent, text }                           流式文本 / 代码增量
plan     { plan: { title, summary, features } }    Planner 解析后的结构化方案
version  { version: VersionDTO（含 html）}         新版本已入库
error    { message }                               可读中文错误
done     { projectId, status }                     结束（成功或失败都会发）
```

---

## 5. 关键取舍

1. **同步流式，而不是任务队列 + Worker 池**
   6–8h 内最简且够用：一次请求内按阶段串行调用模型，全程 SSE 有数据流动不会触发网关空闲超时（Vercel Hobby + Fluid Compute 单函数上限 300s，足够 1–2 次模型调用）。代价：断线不可续传、无法横向扩展。演进方向：任务表 + 队列 + worker 池，SSE 只订阅事件。
2. **生成物 = 单文件 HTML，而不是多文件 React 工程**
   契约极简（输出格式强约束 + 后处理抽取/补齐/校验），换来接近 100% 的可运行率、可直接下载、可任意回滚、可塞进一个 iframe 预览。代价：做不了复杂工程与后端。
3. **预览隔离用「第二 origin + iframe sandbox」，而不是 srcdoc + storage shim**
   `sandbox` 不加 `allow-same-origin` 时 iframe 是 opaque origin，`localStorage` 直接抛 `SecurityError`。解法是让 iframe 与宿主**不同源但允许 same-origin**：本地自动 `localhost ↔ 127.0.0.1`，线上用 `NEXT_PUBLIC_PREVIEW_ORIGIN` 指向同一部署的第二个域名。既保留原生 `localStorage`，又靠浏览器同源策略隔离宿主 DOM/Cookie。
4. **版本 = 全量快照，而不是 diff**
   每次迭代/自愈存完整 HTML（几十 KB）：预览历史版本、回滚、自愈熔断判断都退化成一次查询。代价是存储冗余——这个体量下可忽略。
5. **自愈熔断（每个版本最多自动修复 1 次）+ 只响应运行时错误**
   避免"修不好 → 再报错 → 再修"的无限循环烧额度：只对当前版本触发；同一版本只修一次（`parent_id + kind='heal'` 判定）；忽略 `ResizeObserver loop` 等噪音；heal 版本不再自动修。服务端有权威校验。
6. **存储抽象成异步 `Store` 接口，SQLite 与 Postgres 平权**
   本地零依赖（SQLite 文件）、线上一个 `DATABASE_URL` 切 Postgres（Neon / Supabase / Vercel Postgres / 自建 / compose 里的 db）；SQL 全部收敛在两个 driver 里，路由与 pipeline 一行不改。附带收益：用 PGlite 在单测里跑真实 Postgres 引擎，不依赖 Docker 就能验证 PG SQL 与类型转换（BIGINT 字符串化等）。
7. **自动建表而不是 migration 框架**
   Demo 阶段减少一步部署操作（首次请求 `CREATE TABLE IF NOT EXISTS`），代价是 schema 演进没有版本记录；正式生产应换 migration 工具。
8. **匿名 cookie 归属 + 不可猜测 slug**；**Mock 与真实模型输出同构**（无 Key 时也能被单测/E2E 完整覆盖）；**限流用进程内内存**（单实例够用，多实例需换 DB/Redis）。

---

## 6. 测试与验证

| 验证 | 结果 |
|---|---|
| `pnpm typecheck` / `pnpm build` | ✅ 通过，0 错误 |
| 单元测试 22 项 | ✅ HTML 抽取/补齐/桥接注入、**SQLite 与 Postgres（PGlite）同一份仓储契约**、OpenAI 流式分片解析与错误映射、Pipeline（初始生成事件序列、迭代、自愈闭环 + 熔断、取消信号） |
| HTTP 冒烟 14 项 | ✅ 在 3 种运行时都跑通：① `next dev`（SQLite）② `next start` 指向 Postgres（`pg` 驱动 → PGlite socket 服务，真实 Postgres 协议）③ Docker 等价物：`DOCKER_BUILD=true` standalone `node server.js` |
| 浏览器 E2E 11 项 | ✅ 在 SQLite 与 Postgres 后端各跑一遍：首页 → 示例生成 → 跨 origin 隔离验证 → 真实交互 → 刷新持久化 → 暗色迭代 → 真实触发运行时错误 → bridge 上报 → 自动修复 → 回滚 → 发布页 → 源码弹窗 → 390px 移动端 → 无控制台错误 / 无 hydration 警告 |
| Live HTTP 链路 | ✅ 用本地假 OpenAI 流式端点（`pnpm fake:openai`）跑通 `check:live --edit`：Planner/Builder 流式 delta、usage、`finish_reason`、编辑迭代；并用 `FAKE_REJECT_EXTENDED=1` 验证了「端点不识别 `stream_options`/`thinking` 时自动降级重试」 |
| 真实模型（百炼 Qwen） | ✅ 用本机自测 Key 调 `qwen3.8-flash`（`enable_thinking=false`）跑通 `check:live --edit` 与 live 模式 `smoke`（13/13，含生成 heal 版本）：待办清单 42.9s / 5571 tokens / 293 行 HTML，迭代改主题 43.0s；第二个需求（番茄钟）53.6s / 7825 tokens / 483 行。生成物在真实 Chrome 中交互与 localStorage 正常、无运行时错误；迭代后绿色主题与副标题均按指令生效。对比：`qwen3-coder-flash` 更快（29.3s / 3289 tokens / 503 行）且通过全部检查，但界面更朴素、部分浅灰文字对比度偏低 |
| 真实模型（DeepSeek） | ⏳ 未验证：手头可用的 DeepSeek Key 返回 401 已失效；代码路径与 Qwen 相同（同为 OpenAI 兼容流式接口），填有效 `LLM_API_KEY` 后跑 `pnpm check:live --edit` 即可 |

---

## 7. 目录结构

```
src/
  app/
    page.tsx                     首页（server → HomeClient，注入 LLM 模式）
    project/[id]/page.tsx        项目工作台
    p/[slug]/page.tsx            发布页
    api/health/route.ts          健康检查（DB 连通性 / 存储类型 / LLM 模式）
    api/projects/route.ts        GET 列表 / POST 创建并生成（SSE）
    api/projects/[id]/route.ts   GET 详情 / DELETE
    api/projects/[id]/messages/route.ts   迭代（SSE）
    api/projects/[id]/heal/route.ts       自愈（SSE）
    api/projects/[id]/rollback/route.ts   回滚当前版本
    api/versions/[id]/raw/route.ts        版本 HTML（bridge=1 注入 / bridge=0 源码）
  components/  HomeClient · WorkspaceClient · PublishedView · Brand
  lib/
    store/  types.ts  sqlite.ts  pg.ts  index.ts  store.test.ts
    llm/    types.ts  index.ts  openai.ts  mock.ts  mock-template.ts  prompts.ts
    pipeline.ts  html.ts  bridge.ts  sse.ts  types.ts  owner.ts  rate-limit.ts  slug.ts  errors.ts
    client/ sse.ts  preview.ts   client-utils.ts
scripts/
  smoke.mjs  e2e.mjs  seed.mjs  live-check.mjs  fake-openai-server.mjs  pg-test-server.mjs
Dockerfile  docker-compose.yml  .dockerignore
```

---

## 8. 如果继续投入时间（优先级）

1. **稳定性 / 可规模化（P0）**：生成任务落库 + 队列 + worker 池，SSE 改为订阅（断线重连可恢复）；限流迁 DB/Redis；显式 schema migration；多实例部署。
2. **生成物升级（P1）**：从单文件 HTML 升级到多文件 React/Vite 工程，用真实沙箱（WebContainers / E2B）构建运行，支持生成后端接口与数据库 schema；生成后自动跑 lint/build 做确定性校验。
3. **可视化点选编辑（P1）**：预览内注入 inspector，点选元素 → 带着 selector + outerHTML 下发定向修改，比整页重写更省 token 也更精准。
4. **多模型路由 / Race 模式（P2）**：规划用便宜模型、构建用强模型；必要时并行两个模型按规则（可运行性 + 自检结果）选优，并记录成本/质量看板。
5. **发布与增长（P2）**：自定义域名、访问分析、版本 diff、权限与协作。
6. **评测与可观测（P2）**：每次生成自动打分（能否渲染、有无运行时错误、交互是否完整），沉淀为回归集。

---

## 9. 开发过程与 AI 协作

- 使用 **Claude Code** 完成需求拆解、架构设计、脚手架、核心代码、单元测试、浏览器端到端验证与自查修复；工程约定与边界记录在 `CLAUDE.md`。
- 决策与取舍（为什么不用 srcdoc、为什么自愈要熔断、为什么 SQLite/Postgres 平权）均先写进计划再落地，代码注释里保留"为什么"。
