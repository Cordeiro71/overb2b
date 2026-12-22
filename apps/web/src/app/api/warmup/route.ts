import { z } from 'zod';
import { query } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const strategySchema = z.object({
  warmupStrategy: z.enum(['native_pool', 'hybrid', 'external_only']),
});

export async function GET() {
  try {
    const session = await requireSession();

    const [orgRes, mailboxesRes, logsRes, poolRes] = await Promise.all([
      query<{ warmup_strategy: string }>(`select warmup_strategy from organizations where id = $1`, [
        session.organizationId,
      ]),
      query(
        `select
           m.id, m.email, m.domain, m.mx_group, m.status, m.managed,
           m.warmup_enabled, m.warmup_mode, m.warmup_state, m.warmup_started_at,
           m.warmup_daily_target, m.warmup_ramp_per_day, m.warmup_sent_today,
           m.warmup_score, m.is_seed_pool, m.dns_score, m.bounce_rate,
           c.name as client_name,
           greatest(1, extract(day from (now() - m.warmup_started_at))::int + 1) as warmup_days
         from mailboxes m
         left join clients c on c.id = m.client_id
         where m.organization_id = $1 and m.archived_at is null
         order by m.warmup_started_at desc`,
        [session.organizationId],
      ),
      query(
        // The network mixes organizations. An address of another one is never shown.
        `select wl.id, wl.subject, wl.status, wl.created_at, mf.email as from_email,
                case when mf.managed or mt.organization_id<>$1 then null else wl.error_message end error_message,
                case when mt.organization_id=$1 then mt.email end as to_email
         from warmup_logs wl
         join mailboxes mf on mf.id = wl.from_mailbox_id
         join mailboxes mt on mt.id = wl.to_mailbox_id
         where wl.organization_id = $1
         order by wl.created_at desc
         limit 40`,
        [session.organizationId],
      ),
      query<{ total_pool_mailboxes: string; unique_domains: string; seed_mailboxes: string }>(
        `select
           count(*)::text as total_pool_mailboxes,
           count(distinct domain)::text as unique_domains,
           count(*) filter (where is_seed_pool = true)::text as seed_mailboxes
         from mailboxes
         where organization_id=$1 and warmup_enabled and warmup_mode='native' and status in ('warming','ready','active')
 and exists(select 1 from organizations where id=$1 and warmup_strategy<>'external_only' and coalesce(overroi_account_status,'active')<>'blocked')`,
        [session.organizationId],
      ),
    ]);

    return Response.json({
      canManage: session.role !== 'member',
      strategy: orgRes.rows[0]?.warmup_strategy || 'hybrid',
      mailboxes: mailboxesRes.rows,
      logs: logsRes.rows,
      networkPool: {
        totalMailboxes: Number(poolRes.rows[0]?.total_pool_mailboxes || 0),
        uniqueDomains: Number(poolRes.rows[0]?.unique_domains || 0),
        seedMailboxes: Number(poolRes.rows[0]?.seed_mailboxes || 0),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession();
    if (session.role === 'member')
      return Response.json(
        { error: 'Somente administradores podem alterar a estratégia.' },
        { status: 403 },
      );
    const body = strategySchema.parse(await req.json());
    await query(`update organizations set warmup_strategy = $2, updated_at = now() where id = $1`, [
      session.organizationId,
      body.warmupStrategy,
    ]);
    return Response.json({ strategy: body.warmupStrategy });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: 'Estratégia inválida' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
