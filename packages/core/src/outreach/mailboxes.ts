import { query, withTransaction } from '../db/pool.js';
import { checkDomainDnsHealth, extractDomainFromEmail, mapMxProviderToGroup } from '../email/dns.js';
import type { MailboxCredentials } from '../providers/types.js';
import { encryptJson } from '../security/crypto.js';

export interface NewMailbox {
  organizationId: string;
  clientId: string | null;
  email: string;
  displayName: string;
  provider: string;
  credentials: MailboxCredentials;
  dailyLimit: number;
  /** Already warmed up elsewhere: released at once. */
  ready: boolean;
  warmupMode: 'native' | 'external' | 'off';
  warmupDailyTarget: number;
  warmupRampPerDay: number;
  isSeedPool?: boolean;
  managed?: boolean;
  supplierUid?: string | null;
}

/**
 * Connects a mailbox, or brings back one that was removed with its conversations.
 * Returns null when the address is already in use in the organization.
 */
export async function saveMailbox(box: NewMailbox) {
  const email = box.email.trim().toLowerCase();
  const domain = extractDomainFromEmail(email);
  const dnsReport = await checkDomainDnsHealth(domain);
  const mxGroup = ['google', 'microsoft'].includes(box.provider)
    ? box.provider
    : mapMxProviderToGroup(dnsReport.mx.provider);
  const warm = box.warmupMode !== 'off';
  const { rows } = await query<{ id: string; email: string; status: string }>(
    `insert into mailboxes (
       organization_id, client_id, email, domain, display_name, provider, mx_group,
       credentials_enc, daily_limit, status, warmup_enabled, warmup_mode,
       warmup_daily_target, warmup_ramp_per_day, is_seed_pool,
       dns_health, dns_score, managed, supplier_uid, dns_checked_at
     ) values (
       $1, $2, $3, $4, $5, $6, $7,
       $8, $9, $10, $11, $12,
       $13, $14, $15,
       $16::jsonb, $17, $18, $19, now()
     )
     on conflict (organization_id, lower(email)) do update set
       client_id=excluded.client_id, display_name=excluded.display_name, provider=excluded.provider,
       mx_group=excluded.mx_group, credentials_enc=excluded.credentials_enc, daily_limit=excluded.daily_limit,
       status=excluded.status, warmup_enabled=excluded.warmup_enabled, warmup_mode=excluded.warmup_mode,
       warmup_daily_target=excluded.warmup_daily_target, warmup_ramp_per_day=excluded.warmup_ramp_per_day,
       is_seed_pool=excluded.is_seed_pool, managed=excluded.managed, dns_health=excluded.dns_health,
       dns_score=excluded.dns_score, supplier_uid=coalesce(excluded.supplier_uid,mailboxes.supplier_uid),
       supplier_cancelled_at=case when excluded.supplier_uid is null then mailboxes.supplier_cancelled_at end,
       paid_until=null, send_retry_at=null, resume_status=null, warmup_error=null, warmup_score=null,
       dns_checked_at=now(), archived_at=null, warmup_started_at=now(), last_error=null,
       bounce_base_sent=mailboxes.sent_total, bounce_base_bounced=mailboxes.bounced_total, bounce_rate=0, updated_at=now()
       where mailboxes.archived_at is not null
     returning id, email, status`,
    [
      box.organizationId,
      box.clientId,
      email,
      domain,
      box.displayName.trim(),
      box.provider,
      mxGroup,
      encryptJson(box.credentials),
      box.dailyLimit,
      box.ready || !warm ? 'ready' : 'warming',
      warm,
      box.warmupMode,
      box.warmupDailyTarget,
      box.warmupRampPerDay,
      Boolean(box.isSeedPool),
      JSON.stringify(dnsReport),
      dnsReport.score,
      Boolean(box.managed),
      box.supplierUid ?? null,
    ],
  );
  return rows[0] ? { ...rows[0], dnsScore: dnsReport.score } : null;
}

/**
 * Erases the password and stops the mailbox. Conversations, results and opt-outs stay. One bought through the
 * platform is cancelled by the worker and holds its place in the plan until the paid period ends.
 */
export async function archiveMailbox(organizationId: string, id: string): Promise<boolean> {
  return withTransaction(async (tx) => {
    const res = await tx.query(
      `update mailboxes set archived_at=now(),status='disabled',warmup_enabled=false,credentials_enc=$3,
         last_error=null,updated_at=now(),
         paid_until=case when supplier_uid is not null and supplier_cancelled_at is null then now()+interval '31 days' end
       where id=$1 and organization_id=$2 and archived_at is null returning id`,
      [id, organizationId, encryptJson({})],
    );
    if (!res.rowCount) return false;
    await tx.query('delete from campaign_mailboxes where mailbox_id=$1', [id]);
    await tx.query('delete from automation_mailboxes where mailbox_id=$1', [id]);
    // A follow-up must come from the address that started the conversation.
    await tx.query(
      `update campaign_leads set status='paused',last_error='A caixa desta sequência foi removida.',
         locked_at=null,locked_by=null,updated_at=now()
       where assigned_mailbox_id=$1 and status='in_progress'`,
      [id],
    );
    await tx.query(
      `update automation_runs set status='exited',exit_reason='mailbox_removed',waiting_for_reply=false,wait_until=null,
         last_error='A caixa desta sequência foi removida.',finished_at=now(),locked_at=null,locked_by=null,updated_at=now()
       where assigned_mailbox_id=$1 and status in ('active','waiting')`,
      [id],
    );
    await tx.query(
      "update recovery_imports set status='cancelled',updated_at=now() where mailbox_id=$1 and status in ('queued','reading','preview','failed')",
      [id],
    );
    return true;
  });
}
