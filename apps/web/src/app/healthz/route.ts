import { query } from '@overb2b/core';
import { ensureDbReady } from '@/lib/auth';

/**
 * Standard OverRoi Ecosystem health check endpoint (`/healthz`).
 * Verifies database reachability without exposing sensitive internals.
 */
export async function GET() {
  try {
    await ensureDbReady();
    await query('select 1');
    return Response.json(
      { ok: true, service: 'overb2b', database: 'ok' },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return Response.json(
      { ok: false, service: 'overb2b', database: 'error' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
