import { z } from 'zod';
import { eventKey, withTransaction } from '@overb2b/core';
import { handleApiError, HttpError, requireSession } from '@/lib/auth';

const decision = z.object({
  preview: z.boolean(),
  client: z.string().regex(/^\d+$/),
  activate: z.boolean(),
  token: z.string().optional(),
  contacts: z.array(z.string()).optional(),
  boxes: z.array(z.string()).optional(),
});
const fail = (error: string, status = 409) => Response.json({ error }, { status });

// A preview is bound to the current campaign, audience, senders and first message.
// Re-read all four before accepting the decision. Never enroll a newly eligible address by accident.
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession(),
      { id } = await context.params;
    const parsed = decision.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return fail('Revise o público antes de continuar.', 400);
    const d = parsed.data;
    return await withTransaction(async (tx) => {
      const args = [id, session.organizationId, d.client];
      const {
        rows: [c],
      } = await tx.query(
        `select cp.*,c.name client_name,p.variant,p.control_body,p.ended_at from campaigns cp
    join clients c on c.id=cp.client_id and c.status='active'
    left join commercial_plans p on p.campaign_id=cp.id
    where cp.id=$1 and cp.organization_id=$2 and cp.client_id=$3 for update of cp`,
        args,
      );
      if (!c) return fail('Campanha ou cliente indisponível.', 404);
      if (session.role === 'member' && (d.activate || c.status === 'active'))
        return fail('Liberar envios exige acesso de administrador.', 403);
      const { rows: steps } = await tx.query(
        'select * from campaign_steps where campaign_id=$1 order by step_order',
        [id],
      );
      const { rows: boxes } = await tx.query(
        `select m.id,m.email,m.client_id,cm.mailbox_id is not null selected from mailboxes m
    left join campaign_mailboxes cm on cm.mailbox_id=m.id and cm.campaign_id=$1
    where m.organization_id=$2 and (m.client_id=$3 or m.client_id is null) and m.status in ('active','ready') order by m.id`,
        args,
      );
      const { rows: audience } = await tx.query(
        `select l.id,l.email,l.company,cl.status from outreach_eligible l
    left join campaign_leads cl on cl.lead_id=l.id and cl.campaign_id=$1
    where l.organization_id=$2 and l.client_id=$3 and (cl.id is null or cl.status in ('queued','in_progress')) order by l.id`,
        args,
      );
      const token = eventKey(JSON.stringify({ c, steps, boxes, audience, activate: d.activate }));
      if (d.preview) return Response.json({ token, boxes, audience, campaign: c, first: steps[0] });
      if (!d.token || token !== d.token)
        return fail('O público ou a campanha mudou. Feche e revise novamente.');
      const selected = new Set(d.contacts),
        senders = new Set(d.boxes);
      if (
        !steps.length ||
        !senders.size ||
        boxes.filter((b) => senders.has(b.id)).length !== senders.size
      )
        return fail('Confira as caixas disponíveis.');
      const ids = audience.filter((a) => selected.has(a.id) && !a.status).map((a) => a.id);
      if (
        ids.length !== selected.size ||
        (!ids.length && (!d.activate || !audience.some((a) => a.status)))
      )
        return fail('Escolha contatos elegíveis.');
      if (c.status === 'draft') {
        await tx.query('delete from campaign_mailboxes where campaign_id=$1', [id]);
        await tx.query(
          'insert into campaign_mailboxes(campaign_id,mailbox_id) select $1,unnest($2::bigint[])',
          [id, [...senders]],
        );
      } else if (boxes.some((b) => b.selected !== senders.has(b.id)))
        return fail('As caixas mudaram. Revise a campanha.');
      const enrolled = await tx.query(
        `insert into campaign_leads(campaign_id,lead_id,current_step,status,next_send_at)
     select $1,id,1,'queued',now() from outreach_eligible where organization_id=$2 and client_id=$3 and id=any($4::bigint[]) on conflict do nothing`,
        [...args, ids],
      );
      if (enrolled.rowCount !== ids.length)
        throw new HttpError('O público mudou durante a revisão. Revise novamente.', 409);
      if (d.activate)
        await tx.query("update campaigns set status='active',updated_at=now() where id=$1", [id]);
      return Response.json({ enrolled: ids.length, active: d.activate || c.status === 'active' });
    });
  } catch (e) {
    return handleApiError(e);
  }
}
