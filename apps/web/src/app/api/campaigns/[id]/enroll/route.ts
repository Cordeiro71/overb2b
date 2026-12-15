import { query } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    const campRes = await query<{ id: string; client_id: string }>(
      `select id, client_id from campaigns where id = $1 and organization_id = $2`,
      [id, session.organizationId],
    );
    const camp = campRes.rows[0];
    if (!camp) {
      return Response.json({ error: 'Campanha não encontrada.' }, { status: 404 });
    }

    const res = await query(
      `insert into campaign_leads (campaign_id, lead_id, current_step, status, next_send_at)
       select $1, l.id, 1, 'queued', now()
       from leads l
       where l.organization_id = $2
         and l.client_id = $3
         and l.status = 'active'
         and l.validation_status in ('valid', 'catch_all')
         and not exists (
           select 1 from suppression_list s
           where s.organization_id = $2
             and (s.client_id is null or s.client_id = $3)
             and lower(s.email) = lower(l.email)
         )
       on conflict (campaign_id, lead_id) do nothing`,
      [camp.id, session.organizationId, camp.client_id],
    );

    return Response.json({ enrolled: res.rowCount || 0 });
  } catch (err) {
    return handleApiError(err);
  }
}
