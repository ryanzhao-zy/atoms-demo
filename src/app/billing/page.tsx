import type { Metadata } from 'next';
import BillingClient from '@/components/BillingClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '积分与充值 · Nucleus',
  robots: { index: false, follow: false },
};

export default function BillingPage() {
  return <BillingClient />;
}
