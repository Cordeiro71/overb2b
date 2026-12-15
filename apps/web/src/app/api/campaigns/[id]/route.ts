import { z } from 'zod';
import { query } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const patchSchema = z.object({
  status: z.enum(['draft', 'active', 'paused', 'completed']).optional(),
  mxRoutingEnabled: z.boolean().optional(),
  plainTextOnly: z.boolean().optional(),
  name: z.string().min(2).optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    const campRes = await query(
      `select cp.*, c.name as client_name
       from campaigns cp
       join clients c on c.id = cp.client_id
       where cp.id = $1 and cp.organization_id = $2`,
      [id, session.organizationId],
    );
    if (campRes.rows.length === 0) {
      return Response.json({ error: 'Campanha não encontrada.' }, { status: 404 });
    }

    const [stepsRes, mailboxesRes] = await Promise.all([
      query(`select * from campaign_steps where campaign_id = $1 order by step_order asc`, [id]),
      query(
        `select m.id, m.email, m.mx_group, m.status, m.sent_today, m.daily_limit
         from campaign_mailboxes cm
         join mailboxes m on m.id = cm.mailbox_id
         where cm.campaign_id = $1`,
        [id],
      ),
    ]);

    return Response.json({
      campaign: campRes.rows[0],
      steps: stepsRes.rows,
      mailboxes: mailboxesRes.rows,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = patchSchema.parse(await req.json());

    const res = await query(
      `update campaigns
       set status = coalesce($3, status),
           mx_routing_enabled = coalesce($4, mx_routing_enabled),
           plain_text_only = coalesce($5, plain_text_only),
           name = coalesce($6, name),
           updated_at = now()
       where id = $1 and organization_id = $2
       returning *`,
      [
        id,
        session.organizationId,
        body.status ?? null,
        body.mxRoutingEnabled ?? null,
        body.plainTextOnly ?? null,
        body.name ?? null,
      ],
    );

    if (res.rows.length === 0) {
      return Response.json({ error: 'Campanha não encontrada.' }, { status: 404 });
    }
    return Response.json({ campaign: res.rows[0] });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Dados inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const res = await query(
      `delete from campaigns where id = $1 and organization_id = $2 returning id`,
      [id, session.organizationId],
    );
    if (res.rows.length === 0) {
      return Response.json({ error: 'Campanha não encontrada.' }, { status: 404 });
    }
    return Response.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
