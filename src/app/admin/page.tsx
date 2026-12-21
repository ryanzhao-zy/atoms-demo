import type { Metadata } from 'next';
import AdminClient from '@/components/AdminClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '线上运维台 · Nucleus',
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return <AdminClient />;
}
