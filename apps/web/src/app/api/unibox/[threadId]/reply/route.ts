import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  buildReplyHeaders,
  buildReplySubject,
  decryptJson,
  generateMessageId,
  todayQueue,
  observe,
  withTransaction,
  stripHtmlToPlainText,
  type MailboxCredentials,
} from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';
import { sendUniboxReplyEmail } from '@/lib/smtp-direct';

const replySchema = z.object({
  recoveryKey: z
    .string()
    .regex(/^(?:m:-?\d+|c:\d+:-?\d+:-?\d+)$/)
    .optional(),
  bodyText: z.string().trim().min(1, 'Escreva a resposta antes de enviar'),
});

export async function POST(req: Request, context: { params: Promise<{ threadId: string }> }) {
  try {
    const session = await requireSession();
    const { threadId } = await context.params;
    const body = replySchema.parse(await req.json());

    const prepared = await withTransaction(async (tx) => {
      const tRes = await tx.query<{
        client_id: string;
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
        archived_at: Date | null;
        reply_to: string | null;
      }>(
        `select t.id,t.client_id, t.mailbox_id, t.contact_email, t.subject, t.root_message_id, coalesce((select message_id from conversation_messages where thread_id=t.id order by sent_at desc limit 1),t.last_message_id) last_message_id, t.references_chain,
              m.email as mailbox_email, m.display_name, m.credentials_enc, m.archived_at,
              (select lower(from_email) from messages where thread_id=t.id and direction='inbound' and not is_bounce
               order by sent_at desc,id desc limit 1) as reply_to
       from threads t
       join mailboxes m on m.id = t.mailbox_id and m.organization_id=t.organization_id
         and (m.client_id is null or m.client_id=t.client_id)
       where t.id = $1 and t.organization_id = $2 and t.client_id is not null
         and t.ai_category not in ('unsubscribe','bounce','not_interested')
         and not exists (select 1 from suppression_list s where s.organization_id=t.organization_id
           and (s.client_id is null or s.client_id=t.client_id) and lower(s.email)=lower(t.contact_email)) for update of t`,
        [threadId, session.organizationId],
      );

      const thread = tRes.rows[0];
      if (!thread) {
        return Response.json({ error: 'Conversa indisponível ou contato bloqueado.' }, { status: 404 });
      }
      if (thread.archived_at)
        return Response.json(
          {
            error:
              'A caixa ' +
              thread.mailbox_email +
              ' foi removida. Conecte-a de novo em Envio para responder.',
          },
          { status: 409 },
        );
      // Answer whoever wrote last. It can be a colleague of the original contact.
      const recipient = thread.reply_to || thread.contact_email;
      if (
        recipient !== thread.contact_email.toLowerCase() &&
        (
          await tx.query(
            'select 1 from suppression_list where organization_id=$1 and (client_id is null or client_id=$2) and lower(email)=$3',
            [session.organizationId, thread.client_id, recipient],
          )
        ).rowCount
      )
        return Response.json({ error: 'O contato ' + recipient + ' está bloqueado.' }, { status: 409 });

      const item = body.recoveryKey
        ? (await todayQueue(session.organizationId, thread.client_id, tx, threadId)).find(
            (row) => row.key === body.recoveryKey,
          )
        : undefined;
      if (body.recoveryKey && item?.key !== body.recoveryKey)
        return Response.json(
          { error: 'Esta conversa mudou. Confira a fila Hoje antes de enviar.' },
          { status: 409 },
        );
      const credentials = decryptJson<MailboxCredentials>(thread.credentials_enc);
      const cleanText = stripHtmlToPlainText(body.bodyText);
      const replySubject = buildReplySubject(thread.subject);
      const headers = buildReplyHeaders({
        rootMessageId: thread.root_message_id,
        lastMessageId: thread.last_message_id,
        referencesChain: thread.references_chain || [],
      });

      const messageId = generateMessageId(thread.mailbox_email);
      const requestKey = randomUUID();
      const pending = await tx.query(
        "select 1 from recovery_actions where thread_id=$1 and action='reply_pending'",
        [thread.id],
      );
      if (pending.rowCount)
        return Response.json(
          { error: 'Há um envio sem confirmação. Confira os enviados antes de tentar novamente.' },
          { status: 409 },
        );
      if (item && process.env.DRY_RUN_MODE?.toLowerCase() !== 'true') {
        await observe(session.organizationId, [item], tx);
        await tx.query(
          `insert into recovery_actions(organization_id,client_id,thread_id,actor_id,request_key,item_key,action,details)
        values ($1,$2,$3,$4,$5,$6,'reply_pending',$7)`,
          [
            session.organizationId,
            thread.client_id,
            threadId,
            session.userId,
            requestKey,
            item.key,
            JSON.stringify({
              messageId: item.messageId,
              smtpMessageId: messageId,
              reason: item.reason,
              source: item.source,
            }),
          ],
        );
      }
      return {
        item,
        thread,
        recipient,
        headers,
        credentials,
        cleanText,
        replySubject,
        messageId,
        requestKey,
      };
    });
    if (prepared instanceof Response) return prepared;
    const {
      item,
      thread,
      recipient,
      headers,
      credentials,
      cleanText,
      replySubject,
      messageId,
      requestKey,
    } = prepared;
    const sendRes = await sendUniboxReplyEmail({
      messageId,
      fromEmail: thread.mailbox_email,
      fromName: thread.display_name,
      toEmail: recipient,
      subject: replySubject,
      bodyText: cleanText,
      credentials,
      inReplyTo: headers.inReplyTo,
      references: headers.references,
    });

    if (sendRes.simulated) return Response.json({ simulated: true });
    return await withTransaction(async (tx) => {
      await tx.query('select id from threads where id=$1 for update', [threadId]);
      const msgRes = await tx.query(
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
          recipient,
          replySubject,
          cleanText,
          sendRes.messageId,
          headers.inReplyTo ?? null,
        ],
      );

      await tx.query(
        `update threads
       set last_message_id = $2, references_chain = array_append(references_chain,$2),
           is_unread = case when last_message_id is not distinct from $3 then false else is_unread end,
           last_message_at = now(), updated_at = now()
       where id = $1`,
        [thread.id, sendRes.messageId, thread.last_message_id],
      );

      if (item) {
        if (item.key.startsWith('c:'))
          await tx.query(
            "update commitments set status='done',updated_at=now() where id=$1 and status='open'",
            [item.key.split(':')[1]],
          );
        await tx.query(
          `update recovery_actions set action='reply',created_at=now(),
        details=details || jsonb_build_object('outbound',$3::text)
        where organization_id=$1 and request_key=$2 and action='reply_pending'`,
          [session.organizationId, requestKey, msgRes.rows[0].id],
        );
      }
      return Response.json({
        message: msgRes.rows[0],
        simulated: sendRes.simulated,
      });
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Texto inválido' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
