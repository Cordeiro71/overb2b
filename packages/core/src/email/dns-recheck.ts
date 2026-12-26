import { query } from '../db/pool.js';
import { checkDomainDnsHealth, type DnsHealthReport, mapMxProviderToGroup } from './dns.js';

const minutes = [5, 15, 60, 180, 360, 720];

export function nextDnsCheck(score: number, attempts: number, now = Date.now()) {
  if (score >= 90 || attempts >= minutes.length) return null;
  return new Date(now + minutes[attempts] * 60_000).toISOString();
}

interface Claim {
  id: string;
  organization_id: string;
  domain: string;
  attempt: number;
  claim: string;
}

// A manual check or reconnection replaces the health report and starts a new series.
// Reserve briefly in Postgres, without holding a transaction open during DNS lookups.
export async function recheckPendingDomains(
  lookup: (domain: string) => Promise<DnsHealthReport> = checkDomainDnsHealth,
  run: (sql: string, params: unknown[]) => Promise<{ rows: Claim[] }> = query,
) {
  const { rows } = await run(
    `with due as (
       select id, coalesce((dns_health->>'autoChecks')::int, 0) + 1 as attempt
       from mailboxes
       where archived_at is null and dns_score < 90
         and coalesce((dns_health->>'autoChecks')::int, 0) < $1
         and coalesce((dns_health->>'nextCheckAt')::timestamptz,
                      coalesce(dns_checked_at, created_at) + $2 * interval '1 minute') <= now()
         and coalesce((dns_health->>'claimedAt')::timestamptz, '-infinity') < now() - interval '5 minutes'
       order by dns_checked_at nulls first, id
       limit 4 for update skip locked
     )
     update mailboxes m set dns_health = m.dns_health || jsonb_build_object('claimedAt', now())
     from due where m.id = due.id
     returning m.id, m.organization_id, m.domain, due.attempt, m.dns_health->>'claimedAt' as claim`,
    [minutes.length, minutes[0]],
  );

  const reports = new Map<string, Promise<DnsHealthReport | null>>();
  for (const { domain } of rows) {
    if (!reports.has(domain)) reports.set(domain, lookup(domain).catch(() => null));
  }
  await Promise.all(rows.map(async (box) => {
    const report = await reports.get(box.domain);
    // On failure keep the last real result and timestamp. Never overwrite a newer
    // manual check, another worker's claim, or a mailbox that has since been archived.
    await run(
      `update mailboxes
       set dns_health = (coalesce($4::jsonb, dns_health) - 'claimedAt')
                         || jsonb_build_object('autoChecks', $7::int, 'nextCheckAt', $8::timestamptz),
           dns_score = coalesce($5::int, dns_score),
           dns_checked_at = case when $4 is null then dns_checked_at else now() end,
           mx_group = case when $4 is null then mx_group
                           when provider in ('google', 'microsoft') then provider else $6 end,
           updated_at = now()
       where id = $1 and organization_id = $2 and dns_health->>'claimedAt' = $3
         and archived_at is null and dns_score < 90`,
      [
        box.id, box.organization_id, box.claim,
        report ? JSON.stringify(report) : null, report?.score ?? null,
        report ? mapMxProviderToGroup(report.mx.provider) : null,
        box.attempt, nextDnsCheck(report?.score ?? 0, box.attempt),
      ],
    );
  }));
  return { checked: rows.length };
}
