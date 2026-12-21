import { healthReadyResponse } from '@/lib/health';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** readiness：DB ping + 必需配置；失败 503 */
export function GET() {
  return healthReadyResponse();
}
