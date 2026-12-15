import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, getPool } from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function resolveMigrationsDir(): string {
  const candidates = [
    join(__dirname, 'migrations'),
    resolve(process.cwd(), 'packages/core/dist/db/migrations'),
    resolve(process.cwd(), 'packages/core/src/db/migrations'),
    resolve(process.cwd(), '../../packages/core/dist/db/migrations'),
    resolve(process.cwd(), '../../packages/core/src/db/migrations'),
    '/app/packages/core/dist/db/migrations',
  ];

  for (const dir of candidates) {
    if (existsSync(dir)) return dir;
  }
  throw new Error(
    `OverB2B migrations directory not found. Checked: ${candidates.join(', ')}`,
  );
}

export async function runMigrations(): Promise<string[]> {
  const pool = getPool();
  const migrationsDir = resolveMigrationsDir();
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const client = await pool.connect();
  const applied: string[] = [];

  try {
    // The web app and worker can boot together. Serialize schema discovery and application.
    await client.query("select pg_advisory_lock(hashtext('overb2b:schema'))");
    await client.query(`
      create table if not exists schema_migrations (
        version text primary key,
        applied_at timestamptz not null default now()
      )
    `);

    const existing = await client.query<{ version: string }>(
      'select version from schema_migrations',
    );
    const doneSet = new Set(existing.rows.map((r) => r.version));

    for (const file of files) {
      if (doneSet.has(file)) continue;
      const sql = readFileSync(join(migrationsDir, file), 'utf-8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'insert into schema_migrations (version) values ($1) on conflict do nothing',
          [file],
        );
        await client.query('COMMIT');
        applied.push(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    try {
      await client.query("select pg_advisory_unlock(hashtext('overb2b:schema'))");
    } finally {
      client.release();
    }
  }

  return applied;
}

// Allow direct CLI execution via `npm run migrate`
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('migrate.ts') || process.argv[1].endsWith('migrate.js'));

if (isDirectRun) {
  runMigrations()
    .then((applied) => {
      console.log(
        applied.length > 0
          ? `[OverB2B] Migrations applied: ${applied.join(', ')}`
          : '[OverB2B] Database schema is up to date.',
      );
      return closePool();
    })
    .catch((err) => {
      console.error('[OverB2B] Migration failed:', err);
      process.exit(1);
    });
}
