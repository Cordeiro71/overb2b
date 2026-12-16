import { query } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(req.url);
    const clientId = searchParams.get('clientId');
    const category = searchParams.get('category');
    const status = searchParams.get('status') || 'open';

    const params: unknown[] = [session.organizationId];
    const visible = `(t.history_origin is null
      or exists(select 1 from conversation_messages cm where cm.thread_id=t.id)
      or exists(select 1 from commitments k where k.thread_id=t.id and k.status='open'))`;
    const clauses = ['t.organization_id = $1'];
    if (category !== 'returns') {
      params.push(status);
      clauses.push('t.status = $2');
    }

    if (clientId) {
      params.push(clientId);
      clauses.push(`t.client_id = $${params.length}`);
    }
    if (category === 'returns') {
      clauses.push('upcoming.next_due_at is not null');
    } else if (category && category !== 'all') {
      params.push(category);
      clauses.push(`t.ai_category = $${params.length}`);
    }

    const target = searchParams.get('threadId');
    let pinned = '';
    if (target && /^[1-9]\d{0,17}$/.test(target) && !category) {
      params.push(target);
      clauses[1] = `(t.status = $2 or t.id = $${params.length})`;
      pinned = `(t.id = $${params.length}) desc, `;
    }

    clauses.push(visible);
    // The inbox only renders a preview. The full API remains available to other consumers.
    const compact = searchParams.get('view') === 'list';
    const columns = compact
      ? `t.id,t.client_id,t.contact_name,t.contact_email,t.subject,t.ai_category,
          left(t.ai_summary, 320) ai_summary,t.last_message_at,upcoming.next_due_at,
          c.name client_name,m.email mailbox_email,
          case when nullif(t.ai_summary,'') is null then (
            select left(msg.body_text,320) from conversation_messages msg where msg.thread_id=t.id
            order by msg.sent_at desc,msg.id desc limit 1
          ) end last_snippet`
      : `
         t.*, upcoming.next_due_at,
         c.name as client_name,
         m.email as mailbox_email,
         m.display_name as mailbox_display_name,
         cp.name as campaign_name,
         (select body_text from conversation_messages msg where msg.thread_id = t.id order by msg.sent_at desc limit 1) as last_snippet,
         (select count(*)::int from conversation_messages msg where msg.thread_id = t.id) as message_count`;
    const res = await query(
      `select ${columns} from threads t
       left join lateral (
         select min(due_at) as next_due_at from commitments
         where thread_id=t.id and organization_id=t.organization_id and status='open'
       ) upcoming on true
       left join clients c on c.id = t.client_id and c.organization_id=t.organization_id
       join mailboxes m on m.id = t.mailbox_id
       ${compact ? '' : 'left join campaigns cp on cp.id = t.campaign_id'}
       where ${clauses.join(' and ')}
       order by ${pinned}${category === 'returns' ? 'upcoming.next_due_at asc,' : ''} t.last_message_at desc
       limit 100`,
      params,
    );

    if (compact) return Response.json({ threads: res.rows });
    const countsRes = await query<{ ai_category: string; total: number }>(
      `select ai_category, count(*)::int as total
       from threads t
       where ${visible} and organization_id = $1 and status = 'open' and ($2::bigint is null or client_id=$2)
       group by ai_category`,
      [session.organizationId, clientId],
    );

    return Response.json({
      threads: res.rows,
      categoryCounts: countsRes.rows,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
