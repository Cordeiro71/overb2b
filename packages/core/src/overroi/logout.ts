import type { PoolClient } from 'pg';

export async function applyLogout(db: Pick<PoolClient, 'query'>, jti: string, sub: string, expiry: Date) {
  // O recibo e a baixa compartilham a mesma instrução. Se a baixa falhar, a repetição pode prosseguir.
  const applied = await db.query(
    `with accepted as (
       insert into overroi_logout_jtis (jti, sub, expires_at)
       values ($1, $2, $3) on conflict (jti) do nothing returning sub
     ), revoked as (
       update users set session_version = session_version + 1, updated_at = now()
       where overroi_sub in (select sub from accepted)
     )
     select sub from accepted`,
    [jti, sub, expiry.toISOString()],
  );
  return applied.rows.length > 0;
}
