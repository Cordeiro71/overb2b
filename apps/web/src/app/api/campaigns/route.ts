import { z } from 'zod';
import { query, withTransaction } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const stepSchema = z.object({
  stepOrder: z.coerce.number().int().min(1),
  delayDays: z.coerce.number().int().min(0).default(0),
  subjectTemplate: z.string().min(1, 'Informe o assunto do passo'),
  bodyTemplate: z.string().min(5, 'Informe o corpo do e-mail'),
  isReplyInThread: z.boolean().default(true),
});

const createCampaignSchema = z.object({
  clientId: z.string().min(1, 'Selecione o cliente'),
  name: z.string().min(2, 'Informe o nome da campanha'),
  mxRoutingEnabled: z.boolean().default(true),
  plainTextOnly: z.boolean().default(true),
  stopOnReply: z.boolean().default(true),
  stopOnDomainReply: z.boolean().default(true),
  minDelayMinutes: z.coerce.number().int().min(1).max(60).default(4),
  maxDelayMinutes: z.coerce.number().int().min(2).max(120).default(13),
  sendWindowStart: z.string().default('08:30'),
  sendWindowEnd: z.string().default('18:00'),
  timezone: z.string().default('America/Sao_Paulo'),
  sendDays: z.array(z.number().int().min(1).max(7)).default([1, 2, 3, 4, 5]),
  mailboxIds: z.array(z.string()).default([]),
  steps: z.array(stepSchema).min(1, 'Adicione pelo menos 1 passo na cadência'),
  autoEnrollValidLeads: z.boolean().default(true),
  activateImmediately: z.boolean().default(false),
});

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(req.url);
    const clientId = searchParams.get('clientId');

    const params: unknown[] = [session.organizationId];
    let clientClause = '';
    if (clientId) {
      params.push(clientId);
      clientClause = `and cp.client_id = $2`;
    }

    const res = await query(
      `select
         cp.*,
         c.name as client_name,
         (select count(*)::int from campaign_steps cs where cs.campaign_id = cp.id) as step_count,
         (select count(*)::int from campaign_mailboxes cm where cm.campaign_id = cp.id) as mailbox_count,
         (select count(*)::int from campaign_leads cl where cl.campaign_id = cp.id) as total_enrolled,
         (select count(*)::int from campaign_leads cl where cl.campaign_id = cp.id and cl.status in ('queued', 'in_progress')) as active_leads,
         (select count(*)::int from campaign_leads cl where cl.campaign_id = cp.id and cl.status = 'replied') as replied_leads,
         (select count(*)::int from campaign_leads cl where cl.campaign_id = cp.id and cl.status = 'bounced') as bounced_leads
       from campaigns cp
       join clients c on c.id = cp.client_id
       where cp.organization_id = $1 ${clientClause}
       order by cp.created_at desc`,
      params,
    );

    return Response.json({ campaigns: res.rows });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = createCampaignSchema.parse(await req.json());

    const result = await withTransaction(async (tx) => {
      const campRes = await tx.query<{ id: string }>(
        `insert into campaigns (
           organization_id, client_id, name, status,
           mx_routing_enabled, plain_text_only, stop_on_reply, stop_on_domain_reply,
           min_delay_minutes, max_delay_minutes, send_window_start, send_window_end, timezone, send_days
         ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         returning id`,
        [
          session.organizationId,
          body.clientId,
          body.name.trim(),
          body.activateImmediately ? 'active' : 'draft',
          body.mxRoutingEnabled,
          body.plainTextOnly,
          body.stopOnReply,
          body.stopOnDomainReply,
          body.minDelayMinutes,
          Math.max(body.minDelayMinutes, body.maxDelayMinutes),
          body.sendWindowStart,
          body.sendWindowEnd,
          body.timezone,
          body.sendDays,
        ],
      );
      const campaignId = campRes.rows[0].id;

      for (const step of body.steps) {
        await tx.query(
          `insert into campaign_steps (campaign_id, step_order, delay_days, subject_template, body_template, is_reply_in_thread)
           values ($1, $2, $3, $4, $5, $6)`,
          [
            campaignId,
            step.stepOrder,
            step.delayDays,
            step.subjectTemplate,
            step.bodyTemplate,
            step.isReplyInThread,
          ],
        );
      }

      for (const mbId of body.mailboxIds) {
        await tx.query(
          `insert into campaign_mailboxes (campaign_id, mailbox_id)
           select $1, id from mailboxes where id = $2 and organization_id = $3
           on conflict do nothing`,
          [campaignId, mbId, session.organizationId],
        );
      }

      let enrolledCount = 0;
      if (body.autoEnrollValidLeads) {
        const enrollRes = await tx.query(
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
          [campaignId, session.organizationId, body.clientId],
        );
        enrolledCount = enrollRes.rowCount || 0;
      }

      return { campaignId, enrolledCount };
    });

    return Response.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Dados inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
