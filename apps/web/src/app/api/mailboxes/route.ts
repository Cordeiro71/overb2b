import { z } from 'zod';
import { organizationPlan, platformKeys, query } from '@overb2b/core';
import { handleApiError, requireAdmin, requireSession } from '@/lib/auth';
import { connectMailbox, MailboxAccessError, mailboxSchema } from '@/lib/mailboxes';
import { requireMailbox } from '@/lib/plan';

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(req.url);
    const clientId = searchParams.get('clientId');

    const params: unknown[] = [session.organizationId];
    let clientClause = '';
    if (clientId) {
      params.push(clientId);
      clientClause = searchParams.get('includeShared') === '1'
        ? 'and (m.client_id = $2 or m.client_id is null)'
        : 'and m.client_id = $2';
    }

    const [res, keys] = await Promise.all([
      query(
        `select
         m.id, m.organization_id, m.client_id, c.name as client_name,
         m.email, m.domain, m.display_name, m.mx_group, m.managed, m.supplier_uid is not null purchased,
         m.daily_limit, m.sent_today, m.sent_total, m.bounced_total, m.bounce_rate,
         m.status, m.warmup_enabled, m.warmup_mode, m.warmup_started_at,
         m.warmup_daily_target, m.warmup_ramp_per_day, m.warmup_sent_today, m.warmup_score,
         m.is_seed_pool, m.dns_health, m.dns_score, m.dns_checked_at,
         m.last_sent_at, m.last_synced_at, m.created_at,
         case when m.managed and m.last_error is not null then 'Em manutenção pelo suporte.' else m.last_error end last_error,
         (select count(*)::int from outreach_dispatches d where d.mailbox_id=m.id and d.sent_at is null and d.uncertain_at is not null) unconfirmed
       from mailboxes m
       left join clients c on c.id = m.client_id
       where m.organization_id = $1 and m.archived_at is null ${clientClause}
       order by m.created_at desc`,
        params,
      ),
      platformKeys(),
    ]);

    return Response.json({
      mailboxes: res.rows,
      canManage: session.role !== 'member',
      store: Boolean(keys.inboxKitApiKey),
      managedWarmup: Boolean(keys.mailiveryApiKey),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireAdmin();
    const body = mailboxSchema.parse(await req.json().catch(() => null));
    if (
      body.clientId &&
      !(
        await query('select 1 from clients where id=$1 and organization_id=$2', [
          body.clientId,
          session.organizationId,
        ])
      ).rowCount
    )
      return Response.json({ error: 'Cliente inválido.' }, { status: 404 });
    if (body.guide) {
      const { organizationId, userId } = session;
      if (!body.clientId || !(await query(
        `select 1 from clients c join organizations o on o.id=c.organization_id
           join first_clients f on f.client_id=c.id and f.organization_id=c.organization_id
         where c.id=$1 and c.organization_id=$2 and f.user_id=$3 and c.status='active'
           and o.overroi_account_status is distinct from 'blocked'`,
        [body.clientId, organizationId, userId],
      )).rowCount)
        return Response.json({ error: 'Selecione um cliente ativo.' }, { status: 409 });
      const plan = await organizationPlan(organizationId, 'fresh');
      if (plan.state !== 'active' || plan.limits.mailboxes === 0)
        return Response.json({ error: 'Confira o acesso às caixas no seu plano.' }, { status: 402 });
      body.skipWarmupLock = false;
      body.warmupEnabled = true;
      body.warmupMode = 'native';
      body.isSeedPool = false;
    }
    await requireMailbox(session.organizationId);
    const { mailbox, dnsScore, connection } = await connectMailbox(session.organizationId, body);
    if (body.guide) await query(
      `update first_clients set checked_at=coalesce(checked_at,now())
       where organization_id=$1 and user_id=$2 and client_id=$3`,
      [session.organizationId, session.userId, body.clientId],
    );
    return Response.json({ mailbox, dnsScore, connection }, { status: 201 });
  } catch (err) {
    if (err instanceof MailboxAccessError) return err.response();
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Dados inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
