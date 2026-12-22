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
      // The day of the product is the day in Brazil. In UTC, a send at 21:30 would count for tomorrow.
      options: '-c jit=off -c timezone=America/Sao_Paulo',
      keepAlive: true,
      max: Number(process.env.PG_POOL_MAX || 15),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    // The database may close an idle connection, as in a restart. Without a listener that ends the process.
    globalThis.__overb2bPgPool.on('error', (err) => {
      console.error('[OverB2B] Conexão ociosa com o banco encerrada:', err.message);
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
  // The pool only listens to idle connections. The failed query already carries the error.
  const ignore = () => {};
  client.on('error', ignore);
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
    client.off('error', ignore);
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (globalThis.__overb2bPgPool) {
    await globalThis.__overb2bPgPool.end();
    globalThis.__overb2bPgPool = undefined;
  }
}
