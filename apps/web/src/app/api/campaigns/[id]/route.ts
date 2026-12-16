import { z } from 'zod';
import { query, withTransaction } from '@overb2b/core';
import { handleApiError, HttpError, requireAdmin, requireSession } from '@/lib/auth';

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const patchSchema = z.object({
  status: z.enum(['draft', 'paused', 'completed']).optional(),
  name: z.string().trim().min(2).max(200).optional(),
  mxRoutingEnabled: z.boolean().optional(),
  plainTextOnly: z.boolean().optional(),
  minDelayMinutes: z.coerce.number().int().min(1).max(60).optional(),
  maxDelayMinutes: z.coerce.number().int().min(2).max(120).optional(),
  sendWindowStart: clock.optional(),
  sendWindowEnd: clock.optional(),
  sendDays: z.array(z.number().int().min(1).max(7)).min(1).optional(),
  dailyMaxLeads: z.coerce.number().int().min(1).max(5000).optional(),
  mailboxIds: z
    .array(z.string().regex(/^[1-9]\d{0,17}$/))
    .max(200)
    .optional(),
  steps: z
    .array(
      z.object({
        delayDays: z.coerce.number().int().min(0).max(90),
        subjectTemplate: z.string().trim().min(1, 'Informe o assunto de cada etapa').max(300),
        bodyTemplate: z.string().trim().min(5, 'Escreva a mensagem de cada etapa').max(10000),
        isReplyInThread: z.boolean(),
      }),
    )
    .min(1)
    .max(15)
    .optional(),
});
type Context = { params: Promise<{ id: string }> };
const missing = () => Response.json({ error: 'Campanha não encontrada.' }, { status: 404 });

export async function GET(_req: Request, context: Context) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const campRes = await query(
      `select cp.*, c.name as client_name, p.started_at is not null and p.ended_at is null as testing
       from campaigns cp
       join clients c on c.id = cp.client_id
       left join commercial_plans p on p.campaign_id=cp.id
       where cp.id = $1 and cp.organization_id = $2`,
      [id, session.organizationId],
    );
    if (!campRes.rowCount) return missing();

    const [steps, mailboxes, totals] = await Promise.all([
      query(
        `select s.*,coalesce(d.sent,0) sent,coalesce(d.unconfirmed,0) unconfirmed from campaign_steps s
         left join (
           select split_part(d.action_key,':',3) step,count(*) filter(where d.sent_at is not null)::int sent,
             count(*) filter(where d.sent_at is null and d.uncertain_at is not null)::int unconfirmed
           from outreach_dispatches d join campaign_leads cl on cl.id=d.campaign_lead_id
           where cl.campaign_id=$1 group by 1
         ) d on d.step=s.step_order::text
         where s.campaign_id = $1 order by s.step_order asc`,
        [id],
      ),
      query(
        `select m.id, m.email, m.mx_group, m.status, m.sent_today, m.daily_limit, m.client_id, cm.mailbox_id is not null selected
         from mailboxes m
         left join campaign_mailboxes cm on cm.mailbox_id=m.id and cm.campaign_id=$1
         where m.organization_id=$2 and (m.client_id=$3 or m.client_id is null) and m.archived_at is null
         order by selected desc,m.email`,
        [id, session.organizationId, campRes.rows[0].client_id],
      ),
      query(
        `select cl.status,count(*)::int total,count(*) filter(where cl.last_error is not null)::int warnings
         from campaign_leads cl where cl.campaign_id=$1 group by 1`,
        [id],
      ),
    ]);

    return Response.json({
      campaign: campRes.rows[0],
      steps: steps.rows,
      mailboxes: mailboxes.rows,
      totals: totals.rows,
      canManage: session.role !== 'member',
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request, context: Context) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;
    const body = patchSchema.parse(await req.json());
    const { status, name, ...content } = body;

    const updated = await withTransaction(async (tx) => {
      const {
        rows: [c],
      } = await tx.query(
        `select cp.*,p.started_at is not null and p.ended_at is null testing from campaigns cp
         left join commercial_plans p on p.campaign_id=cp.id
         where cp.id=$1 and cp.organization_id=$2 for update of cp`,
        [id, session.organizationId],
      );
      if (!c) return null;
      const editing = Object.values(content).some((v) => v !== undefined);
      // The engine reads the campaign while it sends. Change the content only while it is stopped.
      if (editing && c.status === 'active' && status !== 'paused')
        throw new HttpError('Pause a campanha antes de editar.', 409);
      const start = body.sendWindowStart ?? c.send_window_start;
      const end = body.sendWindowEnd ?? c.send_window_end;
      const min = body.minDelayMinutes ?? c.min_delay_minutes;
      const max = body.maxDelayMinutes ?? c.max_delay_minutes;
      if (start >= end || min > max) throw new HttpError('Confira os intervalos e a janela de envio.');

      if (body.steps) {
        const { rows: current } = await tx.query(
          'select step_order,body_template from campaign_steps where campaign_id=$1 order by step_order',
          [id],
        );
        const {
          rows: [used],
        } = await tx.query(
          `select coalesce(max(split_part(d.action_key,':',3)::int),0) step from outreach_dispatches d
           join campaign_leads cl on cl.id=d.campaign_lead_id where cl.campaign_id=$1`,
          [id],
        );
        if (body.steps.length < used.step)
          throw new HttpError(`A etapa ${used.step} já foi enviada e não pode ser removida.`, 409);
        if (c.testing && body.steps[0].bodyTemplate !== current[0]?.body_template)
          throw new HttpError('Encerre o teste de mensagem antes de mudar a primeira etapa.', 409);
        for (const [i, s] of body.steps.entries())
          await tx.query(
            `insert into campaign_steps(campaign_id,step_order,delay_days,subject_template,body_template,is_reply_in_thread)
             values($1,$2,$3,$4,$5,$6) on conflict(campaign_id,step_order) do update set delay_days=excluded.delay_days,
               subject_template=excluded.subject_template,body_template=excluded.body_template,
               is_reply_in_thread=excluded.is_reply_in_thread`,
            [id, i + 1, i ? s.delayDays : 0, s.subjectTemplate, s.bodyTemplate, s.isReplyInThread],
          );
        await tx.query('delete from campaign_steps where campaign_id=$1 and step_order>$2', [
          id,
          body.steps.length,
        ]);
      }

      if (body.mailboxIds) {
        const allowed = await tx.query(
          `select id from mailboxes where id=any($1::bigint[]) and organization_id=$2
             and (client_id=$3 or client_id is null) and archived_at is null`,
          [body.mailboxIds, session.organizationId, c.client_id],
        );
        if (allowed.rowCount !== new Set(body.mailboxIds).size)
          throw new HttpError(
            'Uma caixa não está disponível para este cliente. Revise os remetentes.',
            409,
          );
        await tx.query('delete from campaign_mailboxes where campaign_id=$1', [id]);
        await tx.query(
          'insert into campaign_mailboxes(campaign_id,mailbox_id) select $1,unnest($2::bigint[])',
          [id, body.mailboxIds],
        );
      }

      const res = await tx.query(
        `update campaigns
         set status = coalesce($2, status), name = coalesce($3, name),
             mx_routing_enabled = coalesce($4, mx_routing_enabled), plain_text_only = coalesce($5, plain_text_only),
             min_delay_minutes = $6, max_delay_minutes = $7, send_window_start = $8, send_window_end = $9,
             send_days = coalesce($10, send_days), daily_max_leads = coalesce($11, daily_max_leads), updated_at = now()
         where id = $1 returning *`,
        [
          id,
          status ?? null,
          name ?? null,
          body.mxRoutingEnabled ?? null,
          body.plainTextOnly ?? null,
          min,
          max,
          start,
          end,
          body.sendDays ?? null,
          body.dailyMaxLeads ?? null,
        ],
      );
      return res.rows[0];
    });
    return updated ? Response.json({ campaign: updated }) : missing();
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Dados inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}

export async function DELETE(_req: Request, context: Context) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;
    // Dispatch records prevent a second first contact and feed the limits. A campaign that sent is only closed.
    const outcome = await withTransaction(async (tx) => {
      const found = await tx.query(
        `select exists(select 1 from outreach_dispatches d join campaign_leads cl on cl.id=d.campaign_lead_id
           where cl.campaign_id=c.id) used from campaigns c where id=$1 and organization_id=$2 for update`,
        [id, session.organizationId],
      );
      if (!found.rowCount) return null;
      if (found.rows[0].used) {
        await tx.query("update campaigns set status='completed',updated_at=now() where id=$1", [id]);
        return { completed: true };
      }
      await tx.query('delete from campaigns where id=$1', [id]);
      return { deleted: true };
    });
    return outcome ? Response.json(outcome) : missing();
  } catch (err) {
    return handleApiError(err);
  }
}
