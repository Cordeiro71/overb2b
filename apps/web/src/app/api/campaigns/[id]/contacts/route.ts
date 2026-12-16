import { z } from 'zod';
import { query } from '@overb2b/core';
import { handleApiError, requireAdmin, requireSession } from '@/lib/auth';

const PAGE = 50;
const statuses = ['queued', 'in_progress', 'completed', 'replied', 'bounced', 'unsubscribed', 'paused'];
type Context = { params: Promise<{ id: string }> };

export async function GET(req: Request, context: Context) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const params = new URL(req.url).searchParams;
    const status = statuses.includes(params.get('status') || '') ? params.get('status') : null;
    const search = params.get('q')?.trim().toLowerCase().slice(0, 80);
    const page = Math.min(2000, Math.max(1, Number(params.get('page')) || 1));
    const { rows } = await query(
      `select cl.id,cl.status,cl.current_step,cl.next_send_at,cl.last_sent_at,cl.last_error,l.email,l.company,
         concat_ws(' ',l.first_name,l.last_name) name,m.email mailbox,
         (select t.id from threads t where t.lead_id=l.id and t.campaign_id=cl.campaign_id order by t.id desc limit 1) thread_id
       from campaign_leads cl join campaigns c on c.id=cl.campaign_id join leads l on l.id=cl.lead_id
       left join mailboxes m on m.id=cl.assigned_mailbox_id
       where cl.campaign_id=$1 and c.organization_id=$2 and ($3::text is null or cl.status=$3)
         and ($4::text is null or lower(l.email) like $4 or lower(coalesce(l.company,'')) like $4)
       order by coalesce(cl.last_sent_at,'-infinity') desc,cl.id limit $5 offset $6`,
      [
        id,
        session.organizationId,
        status,
        search ? '%' + search.replace(/[\\%_]/g, '\\$&') + '%' : null,
        PAGE + 1,
        (page - 1) * PAGE,
      ],
    );
    return Response.json({ contacts: rows.slice(0, PAGE), more: rows.length > PAGE });
  } catch (err) {
    return handleApiError(err);
  }
}

const schema = z.object({
  action: z.enum(['pause', 'resume']),
  ids: z
    .array(z.string().regex(/^[1-9]\d{0,17}$/))
    .min(1)
    .max(200),
});
export async function POST(req: Request, context: Context) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;
    const body = schema.safeParse(await req.json().catch(() => null));
    if (!body.success) return Response.json({ error: 'Selecione os contatos.' }, { status: 400 });
    const resume = body.data.action === 'resume';
    // The send guard still checks validation, opt-outs, company holds and limits before any message.
    const { rowCount } = await query(
      `update campaign_leads cl set status=case when $4::boolean then
           case when cl.last_sent_at is null then 'queued' else 'in_progress' end else 'paused' end,
         last_error=null,send_failures=0,next_send_at=case when $4 then greatest(cl.next_send_at,now()) else cl.next_send_at end,
         locked_at=null,locked_by=null,updated_at=now()
       from campaigns c,leads l where c.id=cl.campaign_id and l.id=cl.lead_id and cl.campaign_id=$1 and c.organization_id=$2
         and cl.id=any($3::bigint[]) and case when $4 then cl.status='paused' and l.status='active'
           else cl.status in ('queued','in_progress') end`,
      [id, session.organizationId, body.data.ids, resume],
    );
    return Response.json({ changed: rowCount });
  } catch (err) {
    return handleApiError(err);
  }
}
