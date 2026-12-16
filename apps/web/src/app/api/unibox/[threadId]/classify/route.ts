import { query, triageInboundEmail } from '@overb2b/core';
import { handleApiError, requireSession, resolveAiCallContext } from '@/lib/auth';

export async function POST(_req: Request, context: { params: Promise<{ threadId: string }> }) {
  try {
    const session = await requireSession();
    const { threadId } = await context.params;

    const tRes = await query<{
      id: string;
      client_id: string | null;
      contact_email: string;
      subject: string;
      client_name: string | null;
    }>(
      `select t.id, t.client_id, t.contact_email, t.subject, c.name as client_name
       from threads t
       left join clients c on c.id = t.client_id
       where t.id = $1 and t.organization_id = $2`,
      [threadId, session.organizationId],
    );
    const thread = tRes.rows[0];
    if (!thread) {
      return Response.json({ error: 'Conversa não encontrada.' }, { status: 404 });
    }

    const lastInbound = await query<{ body_text: string }>(
      `select body_text from conversation_messages where thread_id = $1 and direction = 'inbound' order by sent_at desc limit 1`,
      [threadId],
    );

    const aiContext = await resolveAiCallContext(session, thread.client_id);
    const triage = await triageInboundEmail({
      fromEmail: thread.contact_email,
      subject: thread.subject,
      bodyText: lastInbound.rows[0]?.body_text || thread.subject,
      clientName: thread.client_name || undefined,
      context: aiContext,
    });

    await query(
      `update threads
       set ai_category = $2, ai_confidence = $3, ai_summary = $4, ai_suggested_reply = $5, updated_at = now()
       where id = $1`,
      [threadId, triage.category, triage.confidence, triage.summary, triage.suggestedReply],
    );

    return Response.json({ triage: { category: triage.category, summary: triage.summary } });
  } catch (err) {
    return handleApiError(err);
  }
}
