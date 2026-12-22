import { z } from 'zod';
import { getAutomationTrigger, withTransaction, type AutomationDefinition } from '@overb2b/core';
import { handleApiError, requireAdmin } from '@/lib/auth';

const enrollSchema = z.object({
  leadId: z
    .string()
    .regex(/^[1-9]\d{0,17}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;
    const body = enrollSchema.parse(await req.json().catch(() => ({})));

    return await withTransaction(async (tx) => {
    // One enrollment at a time in each flow. Two at once would put a contact twice.
    const autoRes = await tx.query<{
      id: string;
      client_id: string;
      status: string;
      definition: AutomationDefinition;
    }>(
      `select id, client_id, status, definition from automations where id = $1 and organization_id = $2 for update`,
      [id, session.organizationId],
    );
    const auto = autoRes.rows[0];
    if (!auto) {
      return Response.json({ error: 'Fluxo não encontrado.' }, { status: 404 });
    }

    if (auto.status === 'archived')
      return Response.json({ error: 'Este fluxo está arquivado.' }, { status: 409 });

    const triggerNode = getAutomationTrigger(auto.definition);
    if (triggerNode?.data.trigger.kind === 'schedule')
      return Response.json(
        { error: 'Escolha uma entrada disponível antes de inscrever contatos.' },
        { status: 422 },
      );
    const entryPolicy = triggerNode?.data.entryPolicy || 'once';
    const triggerData = triggerNode?.data.trigger;
    const mxFilter =
      triggerData && 'mxFilter' in triggerData && triggerData.mxFilter !== 'all'
        ? triggerData.mxFilter
        : null;

    const params: unknown[] = [auto.id, session.organizationId, auto.client_id];
    const extraClauses: string[] = [];

    if (body.leadId) {
      params.push(body.leadId);
      extraClauses.push(`and l.id = $${params.length}`);
    } else if (mxFilter) {
      params.push(mxFilter);
      extraClauses.push(
        mxFilter === 'other'
          ? `and $${params.length}='other' and coalesce(l.mx_provider,'') not in ('google','microsoft')`
          : `and l.mx_provider = $${params.length}`,
      );
    }
    const role = triggerData?.kind === 'mx_segment' ? triggerData.roleContains.trim().toLowerCase() : '';
    if (role && !body.leadId) {
      params.push('%' + role.replace(/[\\%_]/g, '\\$&') + '%');
      extraClauses.push(`and lower(coalesce(l.role_title,'')) like $${params.length}`);
    }

    let policyClause = '';
    if (entryPolicy === 'once') {
      policyClause = `and not exists (select 1 from automation_runs ar where ar.automation_id = $1 and ar.lead_id = l.id)`;
    } else if (entryPolicy === 'after_exit') {
      policyClause = `and not exists (select 1 from automation_runs ar where ar.automation_id = $1 and ar.lead_id = l.id and ar.status in ('active', 'waiting'))`;
    }

    params.push(body.limit);
    const limitParam = `$${params.length}`;

    const insRes = await tx.query(
      `insert into automation_runs (
         automation_id, organization_id, client_id, lead_id, status, current_node_id, next_run_at
       )
       select $1, $2, $3, l.id, 'active', 'trigger', now()
       from outreach_eligible l
       where l.organization_id = $2
         and l.client_id = $3
         ${policyClause}
         ${extraClauses.join(' ')}
       order by l.created_at desc
       limit ${limitParam}
       returning id`,
      params,
    );

    const enrolled = insRes.rowCount || 0;
    if (enrolled > 0) {
      await tx.query(
        `update automations set entered_count = entered_count + $2, updated_at = now() where id = $1`,
        [auto.id, enrolled],
      );
    }

    return Response.json({ enrolled });
    });
  } catch (err) {
    return handleApiError(err);
  }
}
