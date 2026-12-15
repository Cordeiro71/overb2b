import { z } from 'zod';
import {
  buildReplyHeaders,
  buildReplySubject,
  decryptJson,
  query,
  stripHtmlToPlainText,
  type MailboxCredentials,
} from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';
import { sendUniboxReplyEmail } from '@/lib/smtp-direct';

const replySchema = z.object({
  bodyText: z.string().min(1, 'Escreva a resposta antes de enviar'),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ threadId: string }> },
) {
  try {
    const session = await requireSession();
    const { threadId } = await context.params;
    const body = replySchema.parse(await req.json());

    const tRes = await query<{
      id: string;
      mailbox_id: string;
      contact_email: string;
      subject: string;
      root_message_id: string | null;
      last_message_id: string | null;
      references_chain: string[];
      mailbox_email: string;
      display_name: string;
      credentials_enc: string;
    }>(
      `select t.id, t.mailbox_id, t.contact_email, t.subject, t.root_message_id, t.last_message_id, t.references_chain,
              m.email as mailbox_email, m.display_name, m.credentials_enc
       from threads t
       join mailboxes m on m.id = t.mailbox_id and m.organization_id=t.organization_id
         and (m.client_id is null or m.client_id=t.client_id)
       where t.id = $1 and t.organization_id = $2 and t.client_id is not null
         and t.ai_category not in ('unsubscribe','bounce')
         and not exists (select 1 from suppression_list s where s.organization_id=t.organization_id
           and (s.client_id is null or s.client_id=t.client_id) and lower(s.email)=lower(t.contact_email))`,
      [threadId, session.organizationId],
    );

    const thread = tRes.rows[0];
    if (!thread) {
      return Response.json({ error: 'Conversa indisponível ou contato bloqueado.' }, { status: 404 });
    }

    const credentials = decryptJson<MailboxCredentials>(thread.credentials_enc);
    const cleanText = stripHtmlToPlainText(body.bodyText);
    const replySubject = buildReplySubject(thread.subject);
    const headers = buildReplyHeaders({
      rootMessageId: thread.root_message_id,
      lastMessageId: thread.last_message_id,
      referencesChain: thread.references_chain || [],
    });

    const sendRes = await sendUniboxReplyEmail({
      fromEmail: thread.mailbox_email,
      fromName: thread.display_name,
      toEmail: thread.contact_email,
      subject: replySubject,
      bodyText: cleanText,
      credentials,
      inReplyTo: headers.inReplyTo,
      references: headers.references,
    });

    const newChain = Array.from(
      new Set([...(thread.references_chain || []), sendRes.messageId]),
    );

    const msgRes = await query(
      `insert into messages (
         thread_id, organization_id, mailbox_id, direction, from_email, to_email,
         subject, body_text, message_id, in_reply_to, sent_at
       ) values ($1, $2, $3, 'outbound', $4, $5, $6, $7, $8, $9, now())
       returning *`,
      [
        thread.id,
        session.organizationId,
        thread.mailbox_id,
        thread.mailbox_email,
        thread.contact_email,
        replySubject,
        cleanText,
        sendRes.messageId,
        headers.inReplyTo ?? null,
      ],
    );

    await query(
      `update threads
       set last_message_id = $2, references_chain = $3, is_unread = false, last_message_at = now(), updated_at = now()
       where id = $1`,
      [thread.id, sendRes.messageId, newChain],
    );

    return Response.json({
      message: msgRes.rows[0],
      simulated: sendRes.simulated,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Texto inválido' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
