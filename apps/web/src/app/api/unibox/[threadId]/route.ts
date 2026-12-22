import { z } from 'zod';
import { query } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const patchThreadSchema = z.object({
  isUnread: z.boolean().optional(),
  status: z.enum(['open', 'archived', 'snoozed']).optional(),
  aiCategory: z
    .enum([
      'interested',
      'info_requested',
      'ooo',
      'not_interested',
      'unsubscribe',
      'bounce',
      'unclassified',
    ])
    .optional(),
});

export async function GET(_req: Request, context: { params: Promise<{ threadId: string }> }) {
  try {
    const session = await requireSession();
    const { threadId } = await context.params;

    const tRes = await query(
      `select t.*, c.name as client_name, m.email as mailbox_email, m.display_name as mailbox_display_name,
              m.archived_at is not null as mailbox_archived,
              coalesce((select lower(from_email) from messages where thread_id=t.id and direction='inbound' and not is_bounce
                order by sent_at desc,id desc limit 1),lower(t.contact_email)) as reply_to,
              l.company as lead_company, l.role_title as lead_role,
              (select case when count(*)=1 then min(due_at) end from commitments k
               where k.organization_id=t.organization_id and k.thread_id=t.id and k.status='open'
                 and k.action='Registrar resultado da reunião' and k.due_at <= now()) as meeting_due,
              (select json_build_object('to',a.details->>'to','at',a.created_at,
                 'settled',a.created_at<now()-interval '3 minutes' or a.details ? 'uncertain')
               from recovery_actions a where a.thread_id=t.id and a.action='reply_pending') as pending_reply
       from threads t
       left join clients c on c.id = t.client_id
       join mailboxes m on m.id = t.mailbox_id
       left join leads l on l.id=t.lead_id and l.client_id=t.client_id and l.organization_id=t.organization_id
       where t.id = $1 and t.organization_id = $2`,
      [threadId, session.organizationId],
    );
    if (tRes.rows.length === 0) {
      return Response.json({ error: 'Conversa não encontrada.' }, { status: 404 });
    }

    // Mark as read on open
    const [mRes] = await Promise.all([
      query(`select * from conversation_messages where thread_id = $1 order by sent_at asc`, [threadId]),
      tRes.rows[0].is_unread &&
        query('update threads set is_unread=false where id=$1 and organization_id=$2 and is_unread', [
          threadId,
          session.organizationId,
        ]),
    ]);

    return Response.json({
      thread: { ...tRes.rows[0], is_unread: false },
      messages: mRes.rows,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request, context: { params: Promise<{ threadId: string }> }) {
  try {
    const session = await requireSession();
    const { threadId } = await context.params;
    const body = patchThreadSchema.parse(await req.json());

    const res = await query(
      `update threads
       set is_unread = coalesce($3, is_unread),
           status = coalesce($4, status),
           ai_category = coalesce($5, ai_category),
           updated_at = now()
       where id = $1 and organization_id = $2
       returning *`,
      [
        threadId,
        session.organizationId,
        body.isUnread ?? null,
        body.status ?? null,
        body.aiCategory ?? null,
      ],
    );

    if (res.rows.length === 0) {
      return Response.json({ error: 'Conversa não encontrada.' }, { status: 404 });
    }
    return Response.json({ thread: res.rows[0] });
  } catch (err) {
    return handleApiError(err);
  }
}
