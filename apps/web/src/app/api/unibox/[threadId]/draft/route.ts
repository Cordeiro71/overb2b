import { draftUniboxReply, query, briefing, safeSuggestion } from '@overb2b/core';
import { handleApiError, requireSession, resolveAiCallContext } from '@/lib/auth';

export async function POST(req: Request, context: { params: Promise<{ threadId: string }> }) {
  try {
    const session = await requireSession();
    const { threadId } = await context.params;
    const input = (await req.json().catch(() => null)) as { instruction?: unknown } | null;
    const instruction = typeof input?.instruction === 'string' ? input.instruction.trim().slice(0, 400) : '';

    const tRes = await query<{
      id: string;
      client_id: string | null;
      contact_name: string | null;
      lead_company: string | null;
    }>(
      `select t.id, t.client_id, t.contact_name, l.company as lead_company
       from threads t
       left join leads l on l.id=t.lead_id and l.client_id=t.client_id and l.organization_id=t.organization_id
       where t.id = $1 and t.organization_id = $2`,
      [threadId, session.organizationId],
    );
    const thread = tRes.rows[0];
    if (!thread) {
      return Response.json({ error: 'Conversa não encontrada.' }, { status: 404 });
    }

    const mRes = await query<{ direction: 'inbound' | 'outbound'; body_text: string }>(
      `select direction, body_text from conversation_messages where thread_id = $1 order by sent_at asc`,
      [threadId],
    );

    const b = thread.client_id
      ? await briefing(session.organizationId, thread.client_id, threadId)
      : null;
    if (!b || b.risk)
      return Response.json({ error: 'Confira o contexto e responda manualmente.' }, { status: 409 });
    const aiContext = await resolveAiCallContext(session, thread.client_id);
    const result = await draftUniboxReply({
      threadHistory: mRes.rows.map((m) => ({
        direction: m.direction,
        bodyText: m.body_text,
      })),
      leadName: thread.contact_name,
      company: thread.lead_company,
      instruction: [b.instruction, instruction].filter(Boolean).join('\n'),
      context: aiContext,
    });

    if (result.blocked) {
      return Response.json(
        { error: result.blockReason || 'Créditos de IA insuficientes no OverRoi ID.' },
        { status: 402 },
      );
    }

    const previous = mRes.rows
      .slice()
      .reverse()
      .find((m) => m.direction === 'outbound')?.body_text;
    if (!safeSuggestion(result.draft, previous)) {
      return Response.json(
        {
          error:
            'Revise a abordagem manualmente. A sugestão repetiu a mensagem ou não passou pelos critérios de segurança.',
        },
        { status: 409 },
      );
    }
    const saved = await query(
      `update threads set ai_suggested_reply = $2, updated_at = now() where id = $1
       and organization_id=$3 and ai_category not in ('unsubscribe','bounce','not_interested','ooo')
       and (select id from conversation_messages where thread_id=$1 order by sent_at desc,id desc limit 1)=$4`,
      [threadId, result.draft, session.organizationId, b.messageId],
    );

    if (!saved.rowCount)
      return Response.json({ error: 'A conversa mudou. Abra a mensagem mais recente.' }, { status: 409 });
    return Response.json({ draft: result.draft, ai: result.engine !== 'heuristic' });
  } catch (err) {
    return handleApiError(err);
  }
}
