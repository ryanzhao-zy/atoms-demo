import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // 与参考项目一致：构建期静态生成降到 4 个 worker，避免内存峰值触发 OOM
  experimental: { cpus: 4 },
  // pg 走 Node 原生 require（避免打包器改写可选依赖 pg-native）
  serverExternalPackages: ['pg'],
  // Docker 构建时产出独立 server.js（.next/standalone），Vercel / next start 不受影响
  output: process.env.DOCKER_BUILD === 'true' ? 'standalone' : undefined,
};

export default nextConfig;
