import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import PerfConsole from '@/components/perf/PerfConsole';
import { ToastViewport } from '@/components/studio/ToastViewport';
import './globals.css';

export const metadata: Metadata = {
  title: 'Nucleus — 一句话，把想法变成可用的应用',
  description:
    'Atoms 风格的 AI 应用生成工坊：多 Agent 协作，把一句话需求变成可交互、可迭代、可发布、可自动修复的网页应用。',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-bg font-sans text-ink antialiased">
        {children}
        <ToastViewport />
        <PerfConsole />
      </body>
    </html>
  );
}
