import { z } from 'zod';
import { query, withTransaction } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';
import { assertSchedule, clock, sendDays, timezone } from '@/lib/schedule';

const stepSchema = z.object({
  delayDays: z.coerce.number().int().min(0).max(90).default(0),
  subjectTemplate: z.string().trim().min(1, 'Informe o assunto do passo').max(300, 'Encurte o assunto.'),
  bodyTemplate: z.string().trim().min(5, 'Informe o corpo do e-mail').max(10000, 'Encurte a mensagem.'),
  isReplyInThread: z.boolean().default(true),
});

const createCampaignSchema = z.object({
  clientId: z.string().min(1, 'Selecione o cliente'),
  name: z.string().trim().min(2, 'Informe o nome da campanha').max(200, 'Encurte o nome.'),
  mxRoutingEnabled: z.boolean().default(true),
  plainTextOnly: z.boolean().default(true),
  stopOnReply: z.boolean().default(true),
  stopOnDomainReply: z.boolean().default(true),
  minDelayMinutes: z.coerce.number().int().min(1).max(60).default(4),
  maxDelayMinutes: z.coerce.number().int().min(2).max(120).default(13),
  sendWindowStart: clock.default('08:30'),
  sendWindowEnd: clock.default('18:00'),
  timezone: timezone.default('America/Sao_Paulo'),
  sendDays: sendDays.default([1, 2, 3, 4, 5]),
  mailboxIds: z
    .array(z.string().regex(/^[1-9]\d{0,17}$/))
    .max(200)
    .default([])
    .transform((ids) => [...new Set(ids)]),
  steps: z.array(stepSchema).min(1, 'Adicione pelo menos 1 passo na cadência').max(15),
  autoEnrollValidLeads: z.literal(false).optional(),
  activateImmediately: z.literal(false).optional(),
  goal: z
    .object({
      target: z.number().int().min(1).max(999),
      days: z.number().int().min(1).max(365),
      positive: z.number().min(0.01).max(100),
    })
    .optional(),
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
         enrolled.*
       from campaigns cp
       cross join lateral (
         select count(*)::int as total_enrolled,
           count(*) filter (where cl.status in ('queued','in_progress'))::int as active_leads,
           count(*) filter (where cl.status='replied')::int as replied_leads,
           count(*) filter (where cl.status='bounced')::int as bounced_leads
         from campaign_leads cl where cl.campaign_id = cp.id
       ) enrolled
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

    const client = await query(
      "select 1 from clients where id=$1 and organization_id=$2 and status='active'",
      [body.clientId, session.organizationId],
    );
    if (!client.rowCount) return Response.json({ error: 'Cliente inválido.' }, { status: 404 });
    assertSchedule({
      start: body.sendWindowStart,
      end: body.sendWindowEnd,
      min: body.minDelayMinutes,
      max: body.maxDelayMinutes,
    });
    const result = await withTransaction(async (tx) => {
      const allowed = await tx.query(
        "select id from mailboxes where id=any($1::bigint[]) and organization_id=$2 and (client_id=$3 or client_id is null) and status in ('ready','active') for share",
        [body.mailboxIds, session.organizationId, body.clientId],
      );
      if (allowed.rowCount !== body.mailboxIds.length) return null;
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
          'draft',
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

      // The order of the list is the order of the messages.
      for (const [index, step] of body.steps.entries()) {
        await tx.query(
          `insert into campaign_steps (campaign_id, step_order, delay_days, subject_template, body_template, is_reply_in_thread)
           values ($1, $2, $3, $4, $5, $6)`,
          [
            campaignId,
            index + 1,
            index ? step.delayDays : 0,
            step.subjectTemplate,
            step.bodyTemplate,
            step.isReplyInThread,
          ],
        );
      }

      for (const mbId of body.mailboxIds) {
        await tx.query(
          `insert into campaign_mailboxes (campaign_id, mailbox_id)
           select $1, id from mailboxes where id = $2 and organization_id = $3 and (client_id is null or client_id = $4)
           on conflict do nothing`,
          [campaignId, mbId, session.organizationId, body.clientId],
        );
      }

      if (body.goal) {
        const values = {
          ...body.goal,
          qualified: 75,
          booking: 50,
          messages: 2.5,
          daily: 25,
          slots: 0,
          maxAcquisition: 0,
          close: 0,
          effort: 0,
        };
        await tx.query(
          'insert into commercial_plans(organization_id,client_id,campaign_id,assumptions) values($1,$2,$3,$4)',
          [session.organizationId, body.clientId, campaignId, values],
        );
      }
      return { campaignId, enrolledCount: 0 };
    });
    if (!result)
      return Response.json(
        { error: 'Uma caixa não está disponível para este cliente. Revise os remetentes.' },
        { status: 409 },
      );
    return Response.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Dados inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
