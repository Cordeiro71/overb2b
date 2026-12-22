import { query } from '@overb2b/core';
import { handleApiError, requireAdmin, requireSession } from '@/lib/auth';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const filter = searchParams.get('filter') || 'all';

    let statusClause = '';
    if (filter === 'open') statusClause = `and ar.status in ('active', 'waiting')`;
    else if (filter === 'completed') statusClause = `and ar.status = 'completed'`;
    else if (filter === 'exited') statusClause = `and ar.status in ('exited', 'failed')`;

    const res = await query(
      `select
         ar.id, ar.lead_id, ar.status, ar.outcome, ar.exit_reason,
         ar.current_node_id, ar.waiting_for_reply, ar.wait_until, ar.next_run_at,
         ar.entered_at, ar.finished_at, ar.last_error,
         l.email, l.first_name, l.last_name, l.company, l.mx_provider,
         m.email as mailbox_email
       from automation_runs ar
       join leads l on l.id = ar.lead_id
       left join mailboxes m on m.id = ar.assigned_mailbox_id
       where ar.automation_id = $1 and ar.organization_id = $2
         ${statusClause}
       order by ar.entered_at desc
       limit 150`,
      [id, session.organizationId],
    );

    return Response.json({ runs: res.rows });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const runId = searchParams.get('runId');
    if (!runId) {
      return Response.json({ error: 'Escolha o contato.' }, { status: 400 });
    }

    const { rowCount } = await query(
      `update automation_runs
       set status = 'exited', outcome = 'cancelled', exit_reason = 'removed_manually',
           waiting_for_reply = false, wait_until = null, locked_at = null, locked_by = null,
           finished_at = now(), updated_at = now()
       where id = $1 and automation_id = $2 and organization_id = $3 and status in ('active','waiting')`,
      [runId, id, session.organizationId],
    );

    return rowCount
      ? Response.json({ cancelled: true })
      : Response.json({ error: 'Este contato já saiu do fluxo.' }, { status: 409 });
  } catch (err) {
    return handleApiError(err);
  }
}
