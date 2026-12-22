import { z } from 'zod';
import {
  automationDefinitionSchema,
  buildPresetDefinition,
  emptyAutomationDefinition,
  getAutomationTrigger,
  query,
  withTransaction,
  type PresetKey,
} from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const createAutomationSchema = z.object({
  clientId: z.string().min(1, 'Selecione o cliente'),
  name: z.string().min(2, 'Informe o nome do fluxo').max(200),
  description: z.string().max(1000).optional().default(''),
  presetKey: z
    .enum(['outbound_classic', 'ab_offer_test', 'mx_icp_routing', 'cold_reactivation'])
    .optional(),
  definition: automationDefinitionSchema.optional(),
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
      clientClause = `and a.client_id = $2`;
    }

    const res = await query(
      `select
         a.id, a.organization_id, a.client_id, c.name as client_name,
         a.name, a.description, a.status, a.version, a.trigger_kind,
         a.mx_routing_enabled, a.plain_text_only,
         a.entered_count, a.completed_count, a.goal_count,
         a.created_at, a.updated_at,
         jsonb_array_length(a.definition->'nodes')::int as node_count,
         (select count(*)::int from automation_runs ar where ar.automation_id = a.id and ar.status in ('active', 'waiting')) as active_runs,
         (select count(*)::int from automation_mailboxes am where am.automation_id = a.id) as mailbox_count
       from automations a
       join clients c on c.id = a.client_id
       where a.organization_id = $1 and a.status <> 'archived' ${clientClause}
       order by a.updated_at desc`,
      params,
    );

    return Response.json({ automations: res.rows });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = createAutomationSchema.parse(await req.json());

    const clientCheck = await query(
      `select id from clients where id = $1 and organization_id = $2`,
      [body.clientId, session.organizationId],
    );
    if (clientCheck.rows.length === 0) {
      return Response.json({ error: 'Cliente inválido.' }, { status: 404 });
    }

    const def = body.definition
      ? body.definition
      : body.presetKey
        ? buildPresetDefinition(body.presetKey as PresetKey)
        : emptyAutomationDefinition();

    const triggerKind = getAutomationTrigger(def)?.data.trigger.kind || 'lead_imported';

    const created = await withTransaction(async (tx) => {
      const ins = await tx.query<{ id: string; name: string }>(
        `insert into automations (
           organization_id, client_id, name, description, status, trigger_kind, definition
         ) values ($1, $2, $3, $4, 'draft', $5, $6::jsonb)
         returning id, name`,
        [
          session.organizationId,
          body.clientId,
          body.name.trim(),
          body.description.trim(),
          triggerKind,
          JSON.stringify(def),
        ],
      );
      const automationId = ins.rows[0].id;

      // Auto-bind ready/active mailboxes for this client (or shared pool) so setup is effortless
      await tx.query(
        `insert into automation_mailboxes (automation_id, mailbox_id)
         select $1, id from mailboxes
         where organization_id = $2
           and (client_id = $3 or client_id is null)
           and status in ('ready', 'active') and archived_at is null
         on conflict do nothing`,
        [automationId, session.organizationId, body.clientId],
      );

      return ins.rows[0];
    });

    return Response.json({ automation: created }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Dados inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
