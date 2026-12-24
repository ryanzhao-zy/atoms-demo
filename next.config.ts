import type { NextConfig } from 'next';

// 低内存机器的实测结论（见 docs/10-低内存崩溃复现.md）：Turbopack 会按可用 CPU 数拉起多个原生 worker，
// 开发模式下再叠上 Chrome / 多个 next 实例会把系统提交内存打满，表现为
// `FATAL ERROR: ... process out of memory` / `uv_spawn` 失败，页面请求直接挂死（示例打不开）。
// 因此开发模式默认只给 2 个 CPU；需要更快编译时显式覆盖：`NEXT_DEV_CPUS=4 pnpm dev`。
const isDev = process.env.NODE_ENV !== 'production';
const cpus = Number(isDev ? process.env.NEXT_DEV_CPUS || 2 : process.env.NEXT_BUILD_CPUS || 4);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // 构建期静态生成降到 4 个 worker，避免内存峰值触发 OOM；开发模式更保守（见上）
  experimental: { cpus: Number.isFinite(cpus) && cpus > 0 ? cpus : 2 },
  // pg / esbuild 走 Node 原生 require：pg 避免打包器改写可选依赖 pg-native；
  // esbuild 为原生二进制加载器，Turbopack 无法静态打包其平台包（.exe/README 无模块类型），必须运行时 require
  serverExternalPackages: ['pg', 'esbuild'],
  // Docker 构建时产出独立 server.js（.next/standalone），Vercel / next start 不受影响
  output: process.env.DOCKER_BUILD === 'true' ? 'standalone' : undefined,
};

export default nextConfig;
