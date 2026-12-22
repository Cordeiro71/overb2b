import { commercialTick } from './commercial.js';
import { processHistoryBatch } from './history.js';
import http from 'node:http';
import { Queue, Worker } from 'bullmq';
import { closePool, retryPendingAiCharges, runMigrations } from '@overb2b/core';
import { processDueCampaignSends, runMailboxMaintenance } from './campaign-scheduler.js';
import { processDueAutomationRuns } from './automation-engine.js';
import { syncAllActiveMailboxesImap } from './imap-sync.js';
import { infraTick } from './infra.js';
import { stopping } from './stop.js';
import { runWarmupTick } from './warmup-engine.js';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const WORKER_PORT = Number(process.env.WORKER_PORT || 4000);
const SCHEDULER_INTERVAL_MS = Number(process.env.SCHEDULER_INTERVAL_MS || 60_000);
const IMAP_SYNC_INTERVAL_MS = Number(process.env.IMAP_SYNC_INTERVAL_MS || 180_000);
const WARMUP_INTERVAL_MS = Number(process.env.WARMUP_INTERVAL_MS || 300_000);

function parseRedisConnection(urlStr: string) {
  const parsed = new URL(urlStr);
  return {
    host: parsed.hostname || 'localhost',
    port: Number(parsed.port || 6379),
    username: decodeURIComponent(parsed.username) || undefined,
    password: decodeURIComponent(parsed.password) || undefined,
    db: Number(parsed.pathname.slice(1)) || 0,
    ...(parsed.protocol === 'rediss:' && { tls: { servername: parsed.hostname } }),
  };
}

// A tick that outlives its interval must not run twice nor take every slot.
const running = new Set<string>();
// When each job last finished well. A dead campaign tick must not hide behind the others.
const finished: Record<string, string> = {};
const startedAt = Date.now();
const stalled = () =>
  Date.now() - Date.parse(finished['campaign-tick'] || new Date(startedAt).toISOString()) >
  Math.max(15 * 60_000, SCHEDULER_INTERVAL_MS * 5);

let lastHeartbeat = new Date().toISOString();
const counters = {
  campaignSends: 0,
  imapMessages: 0,
  warmupSent: 0,
};

async function start(): Promise<void> {
  console.log('[OverB2B Worker] Iniciando motor de disparo, IMAP e warmup...');

  // 1. Run idempotent Postgres migrations on startup (ideal for Dokploy)
  const applied = await runMigrations();
  console.log(
    applied.length > 0
      ? `[OverB2B Worker] Migrações aplicadas: ${applied.join(', ')}`
      : '[OverB2B Worker] Schema PostgreSQL atualizado.',
  );

  // 2. BullMQ Queue & Worker (Redis-backed repeatable jobs)
  const connection = parseRedisConnection(REDIS_URL);
  const engineQueue = new Queue('overb2b-engine', { connection });

  const worker = new Worker(
    'overb2b-engine',
    async (job) => {
      lastHeartbeat = new Date().toISOString();
      if (running.has(job.name)) return { skipped: true };
      running.add(job.name);
      try {
        const result = await run(job.name);
        finished[job.name] = new Date().toISOString();
        return result;
      } finally {
        running.delete(job.name);
      }
    },
    { connection, concurrency: 5 },
  );

  async function run(name: string) {
      switch (name) {
        case 'campaign-tick': {
          // Each part on its own: a failure in one must not hold the others.
          let failure: unknown;
          const part = async (name: string, work: () => Promise<number | void>) => {
            try {
              return (await work()) || 0;
            } catch (err) {
              failure = err;
              console.error(`[OverB2B Worker] ${name}:`, err instanceof Error ? err.message : err);
              return 0;
            }
          };
          await part('Manutenção das caixas', runMailboxMaintenance);
          const sent = await part('Campanhas', () => processDueCampaignSends(15));
          const autoRuns = await part('Fluxos', () => processDueAutomationRuns(15));
          counters.campaignSends += sent;
          if (sent > 0 || autoRuns > 0) {
            console.log(
              `[OverB2B Worker] Tick: ${sent} e-mail(s) de campanha, ${autoRuns} execução(ões) de fluxo visual.`,
            );
          }
          if (failure) throw failure;
          return { sent, autoRuns };
        }
        case 'commercial-tick':
          return commercialTick();
        case 'infra-tick':
          await retryPendingAiCharges();
          return infraTick();
        case 'history-import': return processHistoryBatch();
        case 'imap-sync': {
          const synced = await syncAllActiveMailboxesImap();
          counters.imapMessages += synced;
          if (synced > 0) console.log(`[OverB2B Worker] ${synced} mensagem(ns) processada(s) via IMAP.`);
          return { synced };
        }
        case 'warmup-tick': {
          const warmed = await runWarmupTick(8);
          counters.warmupSent += warmed;
          if (warmed > 0) console.log(`[OverB2B Worker] ${warmed} disparo(s) de warmup realizados.`);
          return { warmed };
        }
        default:
          return { ignored: name };
      }
  }

  worker.on('failed', (job, err) => {
    console.error(`[OverB2B Worker] Job ${job?.name} falhou:`, err.message);
  });

  // Without a listener, a dropped Redis connection ends the process. BullMQ reconnects by itself.
  worker.on('error', (err) => console.error('[OverB2B Worker] Redis:', err.message));
  engineQueue.on('error', (err) => console.error('[OverB2B Worker] Redis:', err.message));

  // Older versions kept every finished job forever.
  void (async () => {
    while ((await engineQueue.clean(0, 5_000, 'completed')).length && !stopping.now);
    while ((await engineQueue.clean(7 * 86_400_000, 5_000, 'failed')).length && !stopping.now);
  })().catch(() => {});

  const opts = { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } };
  // Register repeatable jobs cleanly
  await engineQueue.upsertJobScheduler(
    'campaign-tick-schedule',
    { every: SCHEDULER_INTERVAL_MS },
    { name: 'campaign-tick', opts },
  );
  await engineQueue.upsertJobScheduler(
    'imap-sync-schedule',
    { every: IMAP_SYNC_INTERVAL_MS },
    { name: 'imap-sync', opts },
  );
  await engineQueue.upsertJobScheduler(
    'warmup-tick-schedule',
    { every: WARMUP_INTERVAL_MS },
    { name: 'warmup-tick', opts },
  );

  await engineQueue.upsertJobScheduler('commercial-schedule', { every: 60_000 }, { name: 'commercial-tick', opts });
  await engineQueue.upsertJobScheduler('infra-schedule', { every: 60_000 }, { name: 'infra-tick', opts });
  await engineQueue.upsertJobScheduler('history-import-schedule',
    { every: 15_000 }, { name: 'history-import', opts });

  // 3. Lightweight HTTP healthcheck server for Dokploy & Web dashboard status badge
  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: stalled() ? 'stalled' : 'ok',
          service: 'overb2b-worker',
          dryRun: String(process.env.DRY_RUN_MODE || '').toLowerCase() === 'true',
          lastHeartbeat,
          jobs: finished,
          counters,
          uptimeSeconds: Math.round(process.uptime()),
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  server.listen(WORKER_PORT, () => {
    console.log(`[OverB2B Worker] Healthcheck ativo na porta ${WORKER_PORT}.`);
  });

  const shutdown = async () => {
    if (stopping.now) return;
    stopping.now = true;
    console.log('[OverB2B Worker] Encerrando graciosamente...');
    // Docker waits 60 seconds. Leave by ourselves a little earlier.
    setTimeout(() => process.exit(1), 55_000).unref();
    server.close();
    try {
      await worker.close();
      await engineQueue.close();
      await closePool();
    } catch (err) {
      console.error('[OverB2B Worker] Encerramento incompleto:', err instanceof Error ? err.message : err);
    }
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('[OverB2B Worker] Erro fatal:', err);
  process.exit(1);
});
