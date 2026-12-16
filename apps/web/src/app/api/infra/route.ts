import { inboxKitAccount, platformKeys, query } from '@overb2b/core';
import { handleApiError, requireAdmin } from '@/lib/auth';
import { planSummary } from '@/lib/plan';
import { isOperator } from '@/lib/platform';

/** Everything the purchase screen shows. Supplier details only reach the operator. */
export async function GET() {
  try {
    const session = await requireAdmin();
    const [keys, plan, operator, domains, orders] = await Promise.all([
      platformKeys(),
      planSummary(session.organizationId),
      isOperator(session),
      query(
        `select d.id,d.name,d.source,d.status,d.nameservers,d.created_at,
           (select count(*)::int from mailbox_orders where domain_id=d.id and status in ('queued','creating','done')
             and not exists(select 1 from mailboxes where id=mailbox_id and archived_at is not null
               and coalesce(paid_until,now())<=now())) used
         from mail_domains d where d.organization_id=$1 and d.status<>'removed'
           and (d.status<>'failed' or d.created_at>now()-interval '2 days')
         order by d.status='active' desc,d.created_at desc`,
        [session.organizationId],
      ),
      query(
        `select o.id,o.username||'@'||d.name email,o.status,o.message,d.status domain_status,o.created_at
         from mailbox_orders o join mail_domains d on d.id=o.domain_id
         where o.organization_id=$1 and (o.status in ('queued','creating')
           or o.status='failed' and o.updated_at>now()-interval '2 days')
         order by o.id`,
        [session.organizationId],
      ),
    ]);
    const account =
      operator && keys.inboxKitApiKey
        ? await inboxKitAccount({ key: keys.inboxKitApiKey }).catch(() => null)
        : null;
    return Response.json(
      {
        available: Boolean(keys.inboxKitApiKey),
        plan,
        domains: domains.rows,
        orders: orders.rows,
        cost: account && { mailbox: account.mailboxPrice, balance: account.balance },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (e) {
    return handleApiError(e);
  }
}
