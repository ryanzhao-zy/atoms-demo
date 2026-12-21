import type { Metadata } from 'next';
import DebugClient from '@/components/DebugClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '调试工具台 · Nucleus',
  robots: { index: false, follow: false },
};

export default function DebugPage() {
  return <DebugClient />;
}
