import { z } from 'zod';
import { getAutomationTrigger, query, type AutomationDefinition } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const enrollSchema = z.object({
  leadId: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = enrollSchema.parse(await req.json().catch(() => ({})));

    const autoRes = await query<{
      id: string;
      client_id: string;
      definition: AutomationDefinition;
    }>(
      `select id, client_id, definition from automations where id = $1 and organization_id = $2`,
      [id, session.organizationId],
    );
    const auto = autoRes.rows[0];
    if (!auto) {
      return Response.json({ error: 'Fluxo não encontrado.' }, { status: 404 });
    }

    const triggerNode = getAutomationTrigger(auto.definition);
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
      extraClauses.push(`and l.mx_provider = $${params.length}`);
    }

    let policyClause = '';
    if (entryPolicy === 'once') {
      policyClause = `and not exists (select 1 from automation_runs ar where ar.automation_id = $1 and ar.lead_id = l.id)`;
    } else if (entryPolicy === 'after_exit') {
      policyClause = `and not exists (select 1 from automation_runs ar where ar.automation_id = $1 and ar.lead_id = l.id and ar.status in ('active', 'waiting'))`;
    }

    params.push(body.limit);
    const limitParam = `$${params.length}`;

    const insRes = await query(
      `insert into automation_runs (
         automation_id, organization_id, client_id, lead_id, status, current_node_id, next_run_at
       )
       select $1, $2, $3, l.id, 'active', 'trigger', now()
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
         ${policyClause}
         ${extraClauses.join(' ')}
       order by l.created_at desc
       limit ${limitParam}
       returning id`,
      params,
    );

    const enrolled = insRes.rowCount || 0;
    if (enrolled > 0) {
      await query(
        `update automations set entered_count = entered_count + $2, updated_at = now() where id = $1`,
        [auto.id, enrolled],
      );
    }

    return Response.json({ enrolled });
  } catch (err) {
    return handleApiError(err);
  }
}
