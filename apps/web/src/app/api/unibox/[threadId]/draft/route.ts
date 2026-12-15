import { draftUniboxReply, query } from '@overb2b/core';
import { handleApiError, requireSession, resolveAiCallContext } from '@/lib/auth';

export async function POST(
  req: Request,
  context: { params: Promise<{ threadId: string }> },
) {
  try {
    const session = await requireSession();
    const { threadId } = await context.params;
    const body = (await req.json().catch(() => ({}))) as { instruction?: string };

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

    const aiContext = await resolveAiCallContext(session, thread.client_id);
    const result = await draftUniboxReply({
      threadHistory: mRes.rows.map((m) => ({
        direction: m.direction,
        bodyText: m.body_text,
      })),
      leadName: thread.contact_name,
      company: thread.lead_company,
      instruction: body.instruction,
      context: aiContext,
    });

    if (result.blocked) {
      return Response.json(
        { error: result.blockReason || 'Créditos de IA insuficientes no OverRoi ID.' },
        { status: 402 },
      );
    }

    await query(
      `update threads set ai_suggested_reply = $2, updated_at = now() where id = $1`,
      [threadId, result.draft],
    );

    return Response.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
