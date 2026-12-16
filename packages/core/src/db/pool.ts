import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

declare global {
  // eslint-disable-next-line no-var
  var __overb2bPgPool: Pool | undefined;
}

export function getDatabaseUrl(): string {
  return (
    process.env.DATABASE_URL ||
    'postgres://overb2b:overb2b_dev_password@localhost:5432/overb2b'
  );
}

export function getPool(): Pool {
  if (!globalThis.__overb2bPgPool) {
    globalThis.__overb2bPgPool = new Pool({
      connectionString: getDatabaseUrl(),
      // JIT compilation costs seconds on our many short, wide queries and never pays for itself.
      options: '-c jit=off',
      max: Number(process.env.PG_POOL_MAX || 15),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  return globalThis.__overb2bPgPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params);
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    // A broken connection must not hide the original error.
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (globalThis.__overb2bPgPool) {
    await globalThis.__overb2bPgPool.end();
    globalThis.__overb2bPgPool = undefined;
  }
}
