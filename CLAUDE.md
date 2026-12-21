# Nucleus（Atoms 风格笔试 Demo）工程约定

## 项目定位
一句话需求 → 多 Agent 流水线生成单文件可交互 Web 应用 → 实时预览 / 对话迭代 / 版本回滚 / 自愈 / 发布。
细节与取舍见 `README.md` 第 5 节。

## 技术栈（与本地参考工程对齐）
- Next.js 16.2.4（App Router, Turbopack）+ React 19 + TypeScript strict
- Tailwind v4（`@tailwindcss/postcss`，主题 token 定义在 `src/app/globals.css` 的 `@theme`）
- lucide-react 图标；无组件库；`clsx` + `tailwind-merge`（`cn()`）
- 存储：`src/lib/store/` 统一异步 `Store` 接口 → SQLite（`node:sqlite`，本地）或 PostgreSQL（`pg` Pool，`DATABASE_URL`）；`serverExternalPackages: ['pg']`
- LLM：OpenAI 兼容协议（`src/lib/llm/openai.ts`），默认配置 DeepSeek 直连（`https://api.deepseek.com` / `deepseek-v4-flash`），无 Key 自动 Mock
- 测试：`node --test` 直接跑 `.ts`（相对导入带 `.ts` 扩展名；只用可擦除 TS 语法，不用 enum/namespace）；Postgres 契约用 `@electric-sql/pglite`
- 浏览器 E2E：`playwright-core` + 本机 Chrome/Edge（不下载浏览器）

## 常用命令
```bash
pnpm dev           # 开发（3000）
pnpm build && pnpm start
pnpm typecheck
pnpm test          # 单测 22 项（含 SQLite + Postgres 仓储契约）
pnpm smoke         # HTTP 冒烟 14 项（需服务在跑；自动识别 mock/live 与 sqlite/postgres）
pnpm e2e           # 浏览器 E2E 11 项（需 mock 模式服务在跑）
pnpm check:live    # 真实模型自检（--edit 加测迭代）
pnpm seed          # Gallery 种子项目（--force 追加）
pnpm pg:test-server  # PGlite socket 服务（5433），验证 Postgres 驱动链路
pnpm fake:openai     # 假 OpenAI 流式端点（4010），验证 live HTTP 链路
```

## 目录职责
- `src/app/api/**`：Route Handler，只做参数校验 / 限流 / 取依赖 / 调 pipeline / 返回 SSE，不写业务逻辑
- `src/lib/pipeline.ts`：仅有的生成编排层（runInitialGeneration / runEdit / runHeal），全部通过 `deps.store` 异步读写
- `src/lib/store/*`：唯一写 SQL 的地方。新增查询必须同时在 `sqlite.ts` 与 `pg.ts` 实现，并在 `store.test.ts` 的共享契约里覆盖
- `src/lib/llm/*`：Provider 抽象（`streamChat` 异步生成器）。Mock 必须输出与真实模型**同构的原始文本**，让解析/校验逻辑在无 Key 时也被完整覆盖
- `src/lib/html.ts` / `bridge.ts`：产物抽取、文档补齐、bridge 注入（纯函数，必须有单测）
- `src/components/*`：客户端组件；页面级 server component 只负责读库（`await getStore().xxx`）与注入初始数据

## 硬约定
1. **密钥只在服务端**：`LLM_API_KEY` / `DATABASE_URL` 等只在服务端读取，绝不进 `NEXT_PUBLIC_*`，绝不提交 `.env.local`。禁止借用其他项目的凭据（包括参考工程里的任何 Key）。环境里已有的 `ANTHROPIC_AUTH_TOKEN` 等会话凭据禁止用于本项目。
2. **预览隔离**：iframe 必须使用第二 origin（`src/lib/client/preview.ts` 的 `getPreviewOrigin()`）+ `sandbox`；不要改回同源 `srcdoc`。线上必须配 `NEXT_PUBLIC_PREVIEW_ORIGIN`（构建期内联，改后要重新构建/部署）。
3. **自愈熔断**：每个版本最多自动修复 1 次（`hasHealChild` 权威校验在服务端）；heal 版本不再触发自愈；忽略 `ResizeObserver loop` 类噪音。
4. **状态一致性**：任何将 `projects.status` 置为 `generating` 的路径，pipeline 的所有出口（成功 / 失败 / 熔断跳过）都必须恢复为 `ready` 或 `error`。
5. **存储双驱动平权**：Postgres 与 SQLite 行为必须一致（时间戳统一为 `number` ms；版本号原子自增；`UNIQUE(project_id, number)`）。改 schema 时两边 + 契约测试一起改。
6. **SSE 事件协议**：改动 `SSEEvent` 需同步 `src/lib/types.ts`、`pipeline.ts` 以及 `HomeClient.tsx` / `WorkspaceClient.tsx` 的消费分支。
7. **验证门槛**：提交前 `pnpm typecheck && pnpm test && pnpm build` 必须通过；改动涉及 UI/沙箱/自愈时再跑 `pnpm smoke` 与 `pnpm e2e`；改存储层时额外用 `pnpm pg:test-server` + `DATABASE_URL` 跑一遍 `pnpm smoke`。
8. **相对导入**：`src/lib` 内部互相引用带 `.ts` 扩展名（Node 直接运行测试需要）；组件/路由使用 `@/lib/...` 别名。
