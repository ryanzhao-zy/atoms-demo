import { healthReadyResponse } from '@/lib/health';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 兼容别名 → readiness（/api/health/ready） */
export function GET() {
  return healthReadyResponse();
}
