import { query } from '@overb2b/core';
import { handleApiError, HttpError, requireSession } from '@/lib/auth';

const PAGE = 50;
const CATEGORIES = new Set([
  'interested',
  'info_requested',
  'ooo',
  'not_interested',
  'unsubscribe',
  'bounce',
  'unclassified',
]);
const identifier = /^[1-9]\d{0,17}$/;

/**
 * Inbox list. By default only conversations somebody answered: outbound messages also create threads
 * and would bury the replies. `before` continues from the last row of the previous page.
 */
export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(req.url);
    const client = searchParams.get('clientId') || null;
    const category = searchParams.get('category') || 'replies';
    const target = searchParams.get('threadId');
    const search = searchParams.get('q')?.trim().toLowerCase().slice(0, 80);
    const before = searchParams.get('before')?.match(/^([0-9T:.Z-]{20,30})_([1-9]\d{0,17})$/);
    if ((client && !identifier.test(client)) || (target && !identifier.test(target)))
      throw new HttpError('Identificador inválido.');

    const params: unknown[] = [session.organizationId];
    const bind = (value: unknown) => '$' + params.push(value);
    const answered = `exists(select 1 from conversation_messages im where im.thread_id=t.id and im.direction='inbound')`;
    const filters: string[] = [];
    if (category === 'returns') filters.push('upcoming.next_due_at is not null');
    else if (category === 'archived') filters.push("t.status='archived'");
    else {
      filters.push("t.status='open'");
      if (category === 'unread') filters.push('t.is_unread');
      if (CATEGORIES.has(category)) filters.push('t.ai_category=' + bind(category));
      // Searching looks everywhere, including conversations that still wait for an answer.
      if (category === 'sent') filters.push('not ' + answered);
      else if (!search) filters.push(answered);
    }
    if (search) {
      const term = bind('%' + search.replace(/[\\%_]/g, '\\$&') + '%');
      filters.push(
        `(lower(t.contact_email) like ${term} or lower(coalesce(t.contact_name,'')) like ${term}
          or lower(t.subject) like ${term} or lower(coalesce(l.company,'')) like ${term})`,
      );
    }
    if (before)
      filters.push(
        `(t.last_message_at,t.id)<(${bind(before[1])}::timestamptz,${bind(before[2])}::bigint)`,
      );

    const scope = ['t.organization_id=$1'];
    if (client) scope.push('t.client_id=' + bind(client));
    // Rolled back imports leave empty threads behind.
    scope.push(`(t.history_origin is null or exists(select 1 from conversation_messages cm where cm.thread_id=t.id)
      or exists(select 1 from commitments k where k.thread_id=t.id and k.status='open'))`);
    const pinned = target ? 't.id=' + bind(target) : '';
    const where = [
      ...scope,
      pinned ? `(${pinned} or (${filters.join(' and ')}))` : filters.join(' and '),
    ];

    const [list, counts] = await Promise.all([
      query<{ id: string; cursor: string }>(
        `select t.id,to_char(t.last_message_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor,t.client_id,t.contact_name,t.contact_email,t.subject,t.ai_category,t.is_unread,t.status,
           left(t.ai_summary,320) ai_summary,t.last_message_at,upcoming.next_due_at,l.company lead_company,
           c.name client_name,m.email mailbox_email,
           (select left(msg.body_text,320) from conversation_messages msg where msg.thread_id=t.id
            order by msg.sent_at desc,msg.id desc limit 1) last_snippet
         from threads t
         left join lateral (
           select min(due_at) next_due_at from commitments
           where thread_id=t.id and organization_id=t.organization_id and status='open'
         ) upcoming on true
         left join leads l on l.id=t.lead_id and l.organization_id=t.organization_id
         left join clients c on c.id=t.client_id and c.organization_id=t.organization_id
         join mailboxes m on m.id=t.mailbox_id
         where ${where.join(' and ')}
         order by ${pinned ? `(${pinned}) desc,` : ''}${category === 'returns' ? 'upcoming.next_due_at asc,' : ''}
           t.last_message_at desc,t.id desc
         limit ${category === 'returns' ? 200 : PAGE + 1}`,
        params,
      ),
      query<{ unread: number; unmatched: number }>(
        `select (select count(*)::int from threads t where t.organization_id=$1 and t.is_unread and t.status='open'
             and ($2::bigint is null or t.client_id=$2)
             and exists(select 1 from conversation_messages im where im.thread_id=t.id and im.direction='inbound')) unread,
           (select count(*)::int from inbox_receipts r join mailboxes m on m.id=r.mailbox_id
            where m.organization_id=$1 and ($2::bigint is null or m.client_id=$2 or m.client_id is null)
              and r.outcome='review' and r.dismissed_at is null and r.received_at is not null) unmatched`,
        [session.organizationId, client],
      ),
    ]);

    const more = category !== 'returns' && list.rows.length > PAGE;
    const threads = more ? list.rows.slice(0, PAGE) : list.rows;
    const last = threads.at(-1);
    return Response.json({
      threads,
      ...counts.rows[0],
      next: more && last ? last.cursor + '_' + last.id : null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
