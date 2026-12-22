import {
  getAutomationTrigger,
  query,
  validateAutomationDefinition,
  type AutomationDefinition,
  type AutomationIssue,
} from '@overb2b/core';

type Result =
  | { automation: { id: string; name: string; status: string } }
  | { error: string; status: number; issues?: AutomationIssue[] };

/** The same rules for the screen and for OverAssist. `clients` limits which ones the caller sees. */
export async function setAutomationStatus(
  organizationId: string,
  id: string,
  status: 'draft' | 'active' | 'paused' | 'archived',
  clients: string[] | null = null,
): Promise<Result> {
  const { rows } = await query<{ status: string; definition: AutomationDefinition }>(
    `select status, definition from automations
     where id=$1 and organization_id=$2 and ($3::bigint[] is null or client_id=any($3))`,
    [id, organizationId, clients],
  );
  const flow = rows[0];
  if (!flow) return { error: 'Fluxo não encontrado.', status: 404 };
  if (flow.status === 'archived')
    return { error: 'Este fluxo foi excluído. Duplique outro ou crie um novo.', status: 409 };
  if (status === 'active') {
    if (getAutomationTrigger(flow.definition)?.data.trigger.kind === 'schedule')
      return {
        error: 'Agendamento diário indisponível. Escolha entrada manual ou por importação.',
        status: 422,
      };
    const issues = validateAutomationDefinition(flow.definition);
    if (issues.length)
      return { error: 'Corrija as pendências destacadas no fluxo antes de ativar.', status: 422, issues };
  }
  const saved = await query<{ id: string; name: string; status: string }>(
    'update automations set status=$3,updated_at=now() where id=$1 and organization_id=$2 returning id,name,status',
    [id, organizationId, status],
  );
  // An archived flow never comes back, so nobody keeps waiting inside it.
  if (saved.rows[0] && status === 'archived')
    await query(
      `update automation_runs set status='exited',outcome='cancelled',exit_reason='flow_archived',waiting_for_reply=false,
         wait_until=null,locked_at=null,locked_by=null,finished_at=now(),updated_at=now()
       where automation_id=$1 and status in ('active','waiting')`,
      [id],
    );
  return saved.rows[0]
    ? { automation: saved.rows[0] }
    : { error: 'Fluxo não encontrado.', status: 404 };
}
