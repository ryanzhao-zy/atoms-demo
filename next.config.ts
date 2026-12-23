import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // 与参考项目一致：构建期静态生成降到 4 个 worker，避免内存峰值触发 OOM
  experimental: { cpus: 4 },
  // pg / esbuild 走 Node 原生 require：pg 避免打包器改写可选依赖 pg-native；
  // esbuild 为原生二进制加载器，Turbopack 无法静态打包其平台包（.exe/README 无模块类型），必须运行时 require
  serverExternalPackages: ['pg', 'esbuild'],
  // Docker 构建时产出独立 server.js（.next/standalone），Vercel / next start 不受影响
  output: process.env.DOCKER_BUILD === 'true' ? 'standalone' : undefined,
};

export default nextConfig;
