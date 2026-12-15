import { query } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(req.url);
    const clientId = searchParams.get('clientId');
    const category = searchParams.get('category');
    const status = searchParams.get('status') || 'open';

    const params: unknown[] = [session.organizationId, status];
    const clauses: string[] = ['t.organization_id = $1', 't.status = $2'];

    if (clientId) {
      params.push(clientId);
      clauses.push(`t.client_id = $${params.length}`);
    }
    if (category && category !== 'all') {
      params.push(category);
      clauses.push(`t.ai_category = $${params.length}`);
    }

    const res = await query(
      `select
         t.*,
         c.name as client_name,
         m.email as mailbox_email,
         m.display_name as mailbox_display_name,
         cp.name as campaign_name,
         (select body_text from messages msg where msg.thread_id = t.id order by msg.sent_at desc limit 1) as last_snippet,
         (select count(*)::int from messages msg where msg.thread_id = t.id) as message_count
       from threads t
       left join clients c on c.id = t.client_id
       join mailboxes m on m.id = t.mailbox_id
       left join campaigns cp on cp.id = t.campaign_id
       where ${clauses.join(' and ')}
       order by t.last_message_at desc
       limit 100`,
      params,
    );

    const countsRes = await query<{ ai_category: string; total: number }>(
      `select ai_category, count(*)::int as total
       from threads
       where organization_id = $1 and status = 'open'
       group by ai_category`,
      [session.organizationId],
    );

    return Response.json({
      threads: res.rows,
      categoryCounts: countsRes.rows,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
