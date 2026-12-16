import { query } from '@overb2b/core';
import { ensureDbReady, getSession } from '@/lib/auth';

export async function GET() {
  try {
    await ensureDbReady();
    await query('select 1');

    let workerStatus: { status: string; uptimeSeconds?: number; dryRun?: boolean } = {
      status: 'unreachable',
    };
    const workerUrl = process.env.WORKER_HEALTH_URL || 'http://worker:4000/health';
    try {
      const res = await fetch(workerUrl, { signal: AbortSignal.timeout(2000) });
      if (res.ok) {
        workerStatus = (await res.json()) as typeof workerStatus;
      }
    } catch {
      // Worker may run on localhost:4000 in local non-docker dev
      try {
        const localRes = await fetch('http://localhost:4000/health', {
          signal: AbortSignal.timeout(1500),
        });
        if (localRes.ok) {
          workerStatus = (await localRes.json()) as typeof workerStatus;
        }
      } catch {
        // Leave unreachable
      }
    }

    // Counters and uptime are for people who work here.
    if (!(await getSession())) return Response.json({ status: 'ok', database: 'connected' });
    return Response.json({
      status: 'ok',
      service: 'overb2b-web',
      database: 'connected',
      worker: workerStatus,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return Response.json(
      {
        status: 'error',
        database: 'disconnected',
      },
      { status: 503 },
    );
  }
}
