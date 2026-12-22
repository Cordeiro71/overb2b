import { z } from 'zod';
import {
  automationDefinitionSchema,
  getAutomationTrigger,
  query,
  validateAutomationDefinition,
  withTransaction,
} from '@overb2b/core';
import { handleApiError, HttpError, requireAdmin, requireSession } from '@/lib/auth';
import { assertSchedule, clock, sendDays, timezone } from '@/lib/schedule';

const updateAutomationSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(1000).optional(),
  definition: automationDefinitionSchema.optional(),
  mxRoutingEnabled: z.boolean().optional(),
  plainTextOnly: z.boolean().optional(),
  stopOnReply: z.boolean().optional(),
  stopOnDomainReply: z.boolean().optional(),
  minDelayMinutes: z.coerce.number().int().min(1).max(60).optional(),
  maxDelayMinutes: z.coerce.number().int().min(1).max(120).optional(),
  sendWindowStart: clock.optional(),
  sendWindowEnd: clock.optional(),
  timezone: timezone.optional(),
  sendDays: sendDays.optional(),
  mailboxIds: z
    .array(z.string().regex(/^[1-9]\d{0,17}$/))
    .max(200)
    .optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    const autoRes = await query(
      `select a.*, c.name as client_name
       from automations a
       join clients c on c.id = a.client_id
       where a.id = $1 and a.organization_id = $2`,
      [id, session.organizationId],
    );
    const automation = autoRes.rows[0];
    if (!automation) {
      return Response.json({ error: 'Fluxo não encontrado.' }, { status: 404 });
    }

    const [mbRes, statsRes, runStatsRes] = await Promise.all([
      query<{ mailbox_id: string }>(
        `select mailbox_id from automation_mailboxes where automation_id = $1`,
        [id],
      ),
      query<{ node_id: string; status: string; handle_taken: string | null; count: number }>(
        `select node_id, status, handle_taken, count(*)::int as count
         from automation_step_logs
         where automation_id = $1
         group by node_id, status, handle_taken`,
        [id],
      ),
      query<{ active: number; waiting: number; completed: number; exited: number }>(
        `select
           count(*) filter (where status = 'active')::int as active,
           count(*) filter (where status = 'waiting')::int as waiting,
           count(*) filter (where status = 'completed')::int as completed,
           count(*) filter (where status in ('exited', 'failed'))::int as exited
         from automation_runs
         where automation_id = $1`,
        [id],
      ),
    ]);

    return Response.json({
      automation,
      mailboxIds: mbRes.rows.map((r) => String(r.mailbox_id)),
      nodeStats: statsRes.rows.map((r) => ({
        nodeId: r.node_id,
        status: r.status,
        handle: r.handle_taken,
        count: r.count,
      })),
      runStats: runStatsRes.rows[0] || { active: 0, waiting: 0, completed: 0, exited: 0 },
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
    const body = updateAutomationSchema.parse(await req.json());

    const existingRes = await query<{
      id: string;
      status: string;
      send_window_start: string;
      send_window_end: string;
      min_delay_minutes: number;
      max_delay_minutes: number;
    }>(
      `select id, status, send_window_start, send_window_end, min_delay_minutes, max_delay_minutes from automations where id = $1 and organization_id = $2`,
      [id, session.organizationId],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return Response.json({ error: 'Fluxo não encontrado.' }, { status: 404 });
    }
    // A paused flow still has contacts inside and goes back to sending as it is.
    if (existing.status !== 'draft' && session.role === 'member')
      return Response.json(
        { error: 'Alterar um fluxo que já foi ativado exige acesso de administrador.' },
        { status: 403 },
      );
    assertSchedule({
      start: body.sendWindowStart ?? existing.send_window_start,
      end: body.sendWindowEnd ?? existing.send_window_end,
      min: body.minDelayMinutes ?? existing.min_delay_minutes,
      max: body.maxDelayMinutes ?? existing.max_delay_minutes,
    });

    if (body.definition && existing.status === 'active') {
      if (getAutomationTrigger(body.definition)?.data.trigger.kind === 'schedule')
        return Response.json(
          { error: 'Agendamento diário indisponível. Escolha entrada manual ou por importação.' },
          { status: 422 },
        );
      const issues = validateAutomationDefinition(body.definition);
      if (issues.length > 0) {
        return Response.json(
          {
            error: 'Não é possível salvar um fluxo ativo com pendências estruturais. Pause ou corrija os alertas.',
            issues,
          },
          { status: 422 },
        );
      }
    }

    const triggerKind = body.definition
      ? getAutomationTrigger(body.definition)?.data.trigger.kind || 'lead_imported'
      : null;

    const updated = await withTransaction(async (tx) => {
      const res = await tx.query(
        `update automations
         set name = coalesce($3, name),
             description = coalesce($4, description),
             definition = coalesce($5::jsonb, definition),
             trigger_kind = coalesce($6, trigger_kind),
             mx_routing_enabled = coalesce($7, mx_routing_enabled),
             plain_text_only = coalesce($8, plain_text_only),
             stop_on_reply = coalesce($9, stop_on_reply),
             stop_on_domain_reply = coalesce($10, stop_on_domain_reply),
             min_delay_minutes = coalesce($11, min_delay_minutes),
             max_delay_minutes = coalesce($12, max_delay_minutes),
             send_window_start = coalesce($13, send_window_start),
             send_window_end = coalesce($14, send_window_end),
             timezone = coalesce($15, timezone),
             send_days = coalesce($16, send_days),
             version = case when $5::jsonb is not null then version + 1 else version end,
             updated_at = now()
         where id = $1 and organization_id = $2
         returning *`,
        [
          id,
          session.organizationId,
          body.name?.trim() ?? null,
          body.description !== undefined ? body.description.trim() : null,
          body.definition ? JSON.stringify(body.definition) : null,
          triggerKind,
          body.mxRoutingEnabled ?? null,
          body.plainTextOnly ?? null,
          body.stopOnReply ?? null,
          body.stopOnDomainReply ?? null,
          body.minDelayMinutes ?? null,
          body.maxDelayMinutes ?? null,
          body.sendWindowStart ?? null,
          body.sendWindowEnd ?? null,
          body.timezone ?? null,
          body.sendDays ?? null,
        ],
      );

      if (body.mailboxIds !== undefined) {
        await tx.query(`delete from automation_mailboxes where automation_id = $1`, [id]);
        const linked = await tx.query(
          `insert into automation_mailboxes (automation_id, mailbox_id)
           select $1, m.id from mailboxes m join automations a on a.id=$1
           where m.id=any($2::bigint[]) and m.organization_id=$3 and a.organization_id=$3 and m.archived_at is null
             and (m.client_id is null or m.client_id=a.client_id)
           on conflict do nothing`,
          [id, body.mailboxIds, session.organizationId],
        );
        // Silently ignoring one would leave the flow sending from the wrong mailboxes.
        if (linked.rowCount !== new Set(body.mailboxIds).size)
          throw new HttpError('Uma caixa não está disponível para este cliente. Revise os remetentes.', 409);
      }

      return res.rows[0];
    });

    return Response.json({ automation: updated });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Definição inválida' }, { status: 400 });
    }
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;
    // Dispatch records prevent a second first contact and feed the limits. A flow that sent is only archived.
    const outcome = await withTransaction(async (tx) => {
      const found = await tx.query<{ used: boolean }>(
        `select exists(select 1 from outreach_dispatches d join automation_runs r on r.id=d.run_id
           where r.automation_id=a.id) used from automations a where id=$1 and organization_id=$2 for update`,
        [id, session.organizationId],
      );
      if (!found.rowCount) return null;
      if (!found.rows[0].used) {
        await tx.query('delete from automations where id=$1', [id]);
        return { deleted: true };
      }
      await tx.query("update automations set status='archived',updated_at=now() where id=$1", [id]);
      await tx.query(
        `update automation_runs set status='exited',outcome='cancelled',exit_reason='flow_archived',waiting_for_reply=false,
           wait_until=null,locked_at=null,locked_by=null,finished_at=now(),updated_at=now()
         where automation_id=$1 and status in ('active','waiting')`,
        [id],
      );
      return { archived: true };
    });
    return outcome
      ? Response.json(outcome)
      : Response.json({ error: 'Fluxo não encontrado.' }, { status: 404 });
  } catch (err) {
    return handleApiError(err);
  }
}
