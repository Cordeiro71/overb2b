import { blockAddress, query, triageInboundEmail, withTransaction } from '@overb2b/core';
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

    const lastInbound = await query<{ id: string; body_text: string; from_email: string }>(
      `select id, body_text, lower(from_email) as from_email from conversation_messages where thread_id = $1 and direction = 'inbound' order by sent_at desc, id desc limit 1`,
      [threadId],
    );
    const inbound = lastInbound.rows[0];
    // Our own text says nothing about what the contact wants.
    if (!inbound)
      return Response.json({ error: 'Ainda não há resposta do contato para classificar.' }, { status: 409 });

    const aiContext = await resolveAiCallContext(session, thread.client_id);
    const triage = await triageInboundEmail({
      fromEmail: inbound.from_email,
      subject: thread.subject,
      bodyText: inbound.body_text || '',
      clientName: thread.client_name || undefined,
      context: aiContext,
    });

    const saved = await withTransaction(async (tx) => {
      const updated = await tx.query(
        `update threads
         set ai_category = $2, ai_confidence = $3, ai_summary = $4, ai_suggested_reply = $5, updated_at = now()
         where id = $1 and organization_id = $6
           and (select id from conversation_messages where thread_id=$1 and direction='inbound'
                order by sent_at desc,id desc limit 1) = $7`,
        [
          threadId,
          triage.category,
          triage.confidence,
          triage.summary,
          triage.suggestedReply,
          session.organizationId,
          inbound.id,
        ],
      );
      // The same as when the message arrived: who asks to leave is blocked.
      if (updated.rowCount && triage.category === 'unsubscribe' && thread.client_id)
        for (const address of new Set([thread.contact_email.toLowerCase(), inbound.from_email]))
          await blockAddress(tx, session.organizationId, thread.client_id, address, false);
      return Boolean(updated.rowCount);
    });
    if (!saved)
      return Response.json({ error: 'A conversa mudou. Abra a mensagem mais recente.' }, { status: 409 });

    return Response.json({ triage: { category: triage.category, summary: triage.summary } });
  } catch (err) {
    return handleApiError(err);
  }
}
