import { query, withTransaction } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    const srcRes = await query(
      `select * from automations where id = $1 and organization_id = $2`,
      [id, session.organizationId],
    );
    const src = srcRes.rows[0];
    if (!src) {
      return Response.json({ error: 'Fluxo não encontrado.' }, { status: 404 });
    }

    const cloned = await withTransaction(async (tx) => {
      const ins = await tx.query<{ id: string; name: string }>(
        `insert into automations (
           organization_id, client_id, name, description, status, trigger_kind, definition,
           mx_routing_enabled, plain_text_only, stop_on_reply, stop_on_domain_reply,
           min_delay_minutes, max_delay_minutes, send_window_start, send_window_end, timezone, send_days
         ) values (
           $1, $2, $3, $4, 'draft', $5, $6::jsonb,
           $7, $8, $9, $10, $11, $12, $13, $14, $15, $16
         ) returning id, name`,
        [
          session.organizationId,
          src.client_id,
          `${src.name} (Cópia)`,
          src.description,
          src.trigger_kind,
          JSON.stringify(src.definition),
          src.mx_routing_enabled,
          src.plain_text_only,
          src.stop_on_reply,
          src.stop_on_domain_reply,
          src.min_delay_minutes,
          src.max_delay_minutes,
          src.send_window_start,
          src.send_window_end,
          src.timezone,
          src.send_days,
        ],
      );

      await tx.query(
        `insert into automation_mailboxes (automation_id, mailbox_id)
         select $1, mailbox_id from automation_mailboxes where automation_id = $2`,
        [ins.rows[0].id, id],
      );

      return ins.rows[0];
    });

    return Response.json({ automation: cloned }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
