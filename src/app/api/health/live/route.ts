export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** liveness：只判进程存活，不查依赖 */
export function GET() {
  return Response.json({ ok: true, time: new Date().toISOString() });
}
