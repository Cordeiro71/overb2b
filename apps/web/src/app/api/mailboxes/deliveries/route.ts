import { z } from 'zod';
import { query, resolveDispatch } from '@overb2b/core';
import { handleApiError, requireAdmin, requireSession } from '@/lib/auth';

/** Deliveries whose acknowledgement was lost. Each one holds its contact until a person checks the sent folder. */
export async function GET() {
  try {
    const session = await requireSession();
    const { rows } = await query(
      `select d.action_key key,l.email,m.email mailbox,d.created_at,d.error,
         coalesce(c.name,a.name) origin from outreach_dispatches d
       join leads l on l.id=d.lead_id join mailboxes m on m.id=d.mailbox_id
       left join campaign_leads cl on cl.id=d.campaign_lead_id left join campaigns c on c.id=cl.campaign_id
       left join automation_runs r on r.id=d.run_id left join automations a on a.id=r.automation_id
       where l.organization_id=$1 and d.sent_at is null and d.uncertain_at is not null
       order by d.created_at desc limit 100`,
      [session.organizationId],
    );
    return Response.json({ deliveries: rows });
  } catch (err) {
    return handleApiError(err);
  }
}

const schema = z.object({ key: z.string().min(3).max(200), delivered: z.boolean() });
export async function POST(req: Request) {
  try {
    const session = await requireAdmin();
    const body = schema.safeParse(await req.json().catch(() => null));
    if (!body.success) return Response.json({ error: 'Confira o envio escolhido.' }, { status: 400 });
    return (await resolveDispatch(session.organizationId, body.data.key, body.data.delivered))
      ? Response.json({ ok: true })
      : Response.json({ error: 'Este envio já foi resolvido.' }, { status: 409 });
  } catch (err) {
    return handleApiError(err);
  }
}
