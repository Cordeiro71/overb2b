import { commercialTick } from './commercial.js';
import { processHistoryBatch } from './history.js';
import http from 'node:http';
import { Queue, Worker } from 'bullmq';
import { closePool, query, recheckPendingDomains, runMigrations } from '@overb2b/core';
import { processDueCampaignSends, runMailboxMaintenance } from './campaign-scheduler.js';
import { processDueAutomationRuns } from './automation-engine.js';
import { syncAllActiveMailboxesImap } from './imap-sync.js';
import { infraTick } from './infra.js';
import { runWarmupTick } from './warmup-engine.js';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const WORKER_PORT = Number(process.env.WORKER_PORT || 4000);
const SCHEDULER_INTERVAL_MS = Number(process.env.SCHEDULER_INTERVAL_MS || 60_000);
const IMAP_SYNC_INTERVAL_MS = Number(process.env.IMAP_SYNC_INTERVAL_MS || 180_000);
const WARMUP_INTERVAL_MS = Number(process.env.WARMUP_INTERVAL_MS || 300_000);

function parseRedisConnection(urlStr: string): { host: string; port: number; password?: string } {
  const parsed = new URL(urlStr);
  return {
    host: parsed.hostname || 'localhost',
    port: Number(parsed.port || 6379),
    password: parsed.password || undefined,
  };
}

// A tick that outlives its interval must not run twice nor take every slot.
const running = new Set<string>();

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
        return await run(job.name);
      } finally {
        running.delete(job.name);
      }
    },
    { connection, concurrency: 5 },
  );

  async function run(name: string) {
      switch (name) {
        case 'campaign-tick': {
          await runMailboxMaintenance();
          const sent = await processDueCampaignSends(15);
          const autoRuns = await processDueAutomationRuns(15);
          counters.campaignSends += sent;
          if (sent > 0 || autoRuns > 0) {
            console.log(
              `[OverB2B Worker] Tick: ${sent} e-mail(s) de campanha, ${autoRuns} execução(ões) de fluxo visual.`,
            );
          }
          return { sent, autoRuns };
        }
        case 'commercial-tick':
          return commercialTick();
        case 'infra-tick':
          return infraTick();
        case 'expire-first-tests':
          if ((await query("select to_regclass('first_delivery') as present")).rows[0]?.present)
            await query(`delete from first_delivery where attempt in (
              select attempt from first_delivery where sent_at <= now() - interval '7 days'
              order by sent_at limit 2000 for update skip locked)`);
          return;
        case 'dns-recheck':
          return recheckPendingDomains();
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

  // Register repeatable jobs cleanly
  await engineQueue.upsertJobScheduler(
    'campaign-tick-schedule',
    { every: SCHEDULER_INTERVAL_MS },
    { name: 'campaign-tick' },
  );
  await engineQueue.upsertJobScheduler(
    'imap-sync-schedule',
    { every: IMAP_SYNC_INTERVAL_MS },
    { name: 'imap-sync' },
  );
  await engineQueue.upsertJobScheduler(
    'warmup-tick-schedule',
    { every: WARMUP_INTERVAL_MS },
    { name: 'warmup-tick' },
  );

  await engineQueue.upsertJobScheduler('commercial-schedule', { every: 60_000 }, { name: 'commercial-tick' });
  await engineQueue.upsertJobScheduler('infra-schedule', { every: 60_000 }, { name: 'infra-tick' });
  await engineQueue.upsertJobScheduler('expire-first-tests', { every: 600_000 }, { name: 'expire-first-tests' });
  await engineQueue.upsertJobScheduler('dns-recheck-schedule', { every: 60_000 }, { name: 'dns-recheck' });
  await engineQueue.upsertJobScheduler('history-import-schedule',
    { every: 15_000 }, { name: 'history-import' });

  // 3. Lightweight HTTP healthcheck server for Dokploy & Web dashboard status badge
  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          service: 'overb2b-worker',
          dryRun: String(process.env.DRY_RUN_MODE || '').toLowerCase() === 'true',
          lastHeartbeat,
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
    console.log('[OverB2B Worker] Encerrando graciosamente...');
    server.close();
    await worker.close();
    await engineQueue.close();
    await closePool();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('[OverB2B Worker] Erro fatal:', err);
  process.exit(1);
});
