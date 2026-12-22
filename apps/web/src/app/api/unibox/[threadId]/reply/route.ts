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
  DeliveryError,
  query,
  type FailureKind,
  type MailboxCredentials,
} from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';
import { registerReply, type ReservedReply } from '@/lib/replies';
import { sendUniboxReplyEmail } from '@/lib/smtp-direct';

const REFUSED: Record<Exclude<FailureKind, 'uncertain'>, string> = {
  recipient: 'A resposta não saiu: o endereço de destino não existe.',
  rejected: 'A resposta não saiu: o provedor da caixa recusou a mensagem.',
  credentials: 'A resposta não saiu: a senha da caixa foi recusada. Atualize-a em Envio.',
  connection: 'A resposta não saiu: sem conexão com o servidor da caixa. Tente de novo.',
};

const replySchema = z.object({
  recoveryKey: z
    .string()
    .regex(/^(?:m:-?\d+|c:\d+:-?\d+:-?\d+)$/)
    .optional(),
  /** The same key on a second try never sends twice. */
  requestKey: z.string().uuid().optional(),
  bodyText: z
    .string()
    .trim()
    .min(1, 'Escreva a resposta antes de enviar')
    .max(50_000, 'A resposta é longa demais.'),
});

export async function POST(req: Request, context: { params: Promise<{ threadId: string }> }) {
  try {
    const session = await requireSession();
    const { threadId } = await context.params;
    const body = replySchema.parse(await req.json());

    const dryRun = process.env.DRY_RUN_MODE?.toLowerCase() === 'true';
    const requestKey = body.requestKey ?? randomUUID();

    const prepared = await withTransaction(async (tx) => {
      const prior = await tx.query<{ action: string; thread_id: string; outbound: string | null }>(
        "select action,thread_id,details->>'outbound' outbound from recovery_actions where organization_id=$1 and request_key=$2",
        [session.organizationId, requestKey],
      );
      if (prior.rows[0]?.outbound && prior.rows[0].thread_id === threadId) {
        const sent = await tx.query('select * from messages where id=$1 and organization_id=$2', [
          prior.rows[0].outbound,
          session.organizationId,
        ]);
        return Response.json({ message: sent.rows[0], repeated: true });
      }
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
        can_send: boolean;
        client_active: boolean;
      }>(
        `select t.id,t.client_id, t.mailbox_id, t.contact_email, t.subject, t.root_message_id, coalesce((select message_id from conversation_messages where thread_id=t.id order by sent_at desc limit 1),t.last_message_id) last_message_id, t.references_chain,
              m.email as mailbox_email, m.display_name, m.credentials_enc, m.archived_at,
              o.plan_active and coalesce(o.overroi_account_status,'active')<>'blocked' as can_send,
              c.status='active' as client_active,
              (select lower(from_email) from messages where thread_id=t.id and direction='inbound' and not is_bounce
               order by sent_at desc,id desc limit 1) as reply_to
       from threads t
       join organizations o on o.id=t.organization_id
       join clients c on c.id=t.client_id
       join mailboxes m on m.id = t.mailbox_id and m.organization_id=t.organization_id
         and (m.client_id is null or m.client_id=t.client_id)
       where t.id = $1 and t.organization_id = $2 and t.client_id is not null
         and t.ai_category not in ('unsubscribe','bounce')
         -- A return scheduled by a person outlives an old refusal.
         and (t.ai_category<>'not_interested' or $3::boolean)
         and not exists (select 1 from suppression_list s where s.organization_id=t.organization_id
           and (s.client_id is null or s.client_id=t.client_id) and lower(s.email)=lower(t.contact_email)) for update of t`,
        [threadId, session.organizationId, Boolean(body.recoveryKey?.startsWith('c:'))],
      );

      const thread = tRes.rows[0];
      if (!thread) {
        return Response.json({ error: 'Conversa indisponível ou contato bloqueado.' }, { status: 404 });
      }
      if (!thread.can_send)
        return Response.json(
          { error: 'O envio está parado porque não há um plano ativo. Confira o plano em Configurações.' },
          { status: 402 },
        );
      if (!thread.client_active)
        return Response.json({ error: 'Este cliente está arquivado. Reative-o para responder.' }, { status: 409 });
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
      let credentials: MailboxCredentials;
      try {
        credentials = decryptJson<MailboxCredentials>(thread.credentials_enc);
      } catch {
        return Response.json(
          { error: 'Não foi possível ler a senha da caixa ' + thread.mailbox_email + '. Digite-a de novo em Envio.' },
          { status: 409 },
        );
      }
      const cleanText = stripHtmlToPlainText(body.bodyText);
      const replySubject = buildReplySubject(thread.subject);
      const headers = buildReplyHeaders({
        rootMessageId: thread.root_message_id,
        lastMessageId: thread.last_message_id,
        referencesChain: thread.references_chain || [],
      });

      const messageId = generateMessageId(thread.mailbox_email);
      const pending = await tx.query(
        "select 1 from recovery_actions where thread_id=$1 and action='reply_pending'",
        [thread.id],
      );
      if (pending.rowCount)
        return Response.json(
          { error: 'Há uma resposta sem confirmação. Confira os enviados antes de tentar de novo.' },
          { status: 409 },
        );
      const details: ReservedReply = {
        ...(item && { messageId: item.messageId, reason: item.reason, source: item.source }),
        smtpMessageId: messageId,
        from: thread.mailbox_email,
        to: recipient,
        subject: replySubject,
        text: cleanText,
        inReplyTo: headers.inReplyTo ?? null,
        answered: thread.last_message_id,
      };
      const itemKey = item?.key ?? 'r:' + messageId;
      if (!dryRun) {
        if (item) await observe(session.organizationId, [item], tx);
        await tx.query(
          `insert into recovery_actions(organization_id,client_id,thread_id,actor_id,request_key,item_key,action,details)
           values ($1,$2,$3,$4,$5,$6,'reply_pending',$7)`,
          [
            session.organizationId,
            thread.client_id,
            threadId,
            session.userId,
            requestKey,
            itemKey,
            JSON.stringify(details),
          ],
        );
      }
      return { thread, references: headers.references, credentials, details, itemKey };
    });
    if (prepared instanceof Response) return prepared;
    const { thread, references, credentials, details, itemKey } = prepared;

    try {
      const sent = await sendUniboxReplyEmail({
        messageId: details.smtpMessageId,
        fromEmail: thread.mailbox_email,
        fromName: thread.display_name,
        toEmail: details.to,
        subject: details.subject,
        bodyText: details.text,
        credentials,
        inReplyTo: details.inReplyTo ?? undefined,
        references,
      });
      if (sent.simulated) return Response.json({ simulated: true });
      details.smtpMessageId = sent.messageId;
    } catch (error) {
      if (!(error instanceof DeliveryError) || error.kind === 'uncertain') {
        await query(
          `update recovery_actions set details=details||'{"uncertain":true}' where organization_id=$1 and request_key=$2`,
          [session.organizationId, requestKey],
        );
        console.error('[Unibox] Resposta sem confirmação:', error instanceof Error ? error.message : error);
        return Response.json(
          { error: 'A conexão caiu antes da confirmação. Confira a pasta Enviados e diga se a resposta saiu.' },
          { status: 502 },
        );
      }
      // The server answered no. Nothing left, so nothing holds the conversation.
      await query(
        "delete from recovery_actions where organization_id=$1 and request_key=$2 and action='reply_pending'",
        [session.organizationId, requestKey],
      );
      console.warn('[Unibox] Resposta recusada:', error.message);
      return Response.json({ error: REFUSED[error.kind], notSent: true }, { status: 502 });
    }

    const message = await withTransaction(async (tx) => {
      await tx.query('select id from threads where id=$1 for update', [threadId]);
      return registerReply(tx, session.organizationId, threadId, {
        request_key: requestKey,
        item_key: itemKey,
        details,
        created_at: new Date(),
      });
    });
    return Response.json({ message, simulated: false });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Texto inválido' }, { status: 400 });
    }
    return handleApiError(err);
  }
}

/** A person checked the sent folder and tells what happened to a reply without confirmation. */
export async function PATCH(req: Request, context: { params: Promise<{ threadId: string }> }) {
  try {
    const session = await requireSession();
    const { threadId } = await context.params;
    const { delivered } = z.object({ delivered: z.boolean() }).parse(await req.json());
    return await withTransaction(async (tx) => {
      await tx.query('select id from threads where id=$1 and organization_id=$2 for update', [
        threadId,
        session.organizationId,
      ]);
      const {
        rows: [pending],
      } = await tx.query(
        `select request_key,item_key,details,created_at,
           created_at<now()-interval '3 minutes' or details ? 'uncertain' as settled
         from recovery_actions where thread_id=$1 and organization_id=$2 and action='reply_pending' for update`,
        [threadId, session.organizationId],
      );
      if (!pending) return Response.json({ error: 'Esta resposta já foi resolvida.' }, { status: 409 });
      if (!pending.settled)
        return Response.json({ error: 'O envio ainda está em andamento. Aguarde um instante.' }, { status: 409 });
      if (!delivered) {
        await tx.query('delete from recovery_actions where organization_id=$1 and request_key=$2', [
          session.organizationId,
          pending.request_key,
        ]);
        return Response.json({ text: pending.details.text ?? null });
      }
      // Older reservations did not keep the text.
      const thread = (
        await tx.query(
          `select m.email,t.contact_email,t.subject from threads t join mailboxes m on m.id=t.mailbox_id where t.id=$1`,
          [threadId],
        )
      ).rows[0];
      const message = await registerReply(
        tx,
        session.organizationId,
        threadId,
        {
          ...pending,
          details: {
            from: thread.email,
            to: thread.contact_email,
            subject: buildReplySubject(thread.subject),
            text: '[Resposta confirmada manualmente. O texto está na pasta Enviados da caixa.]',
            inReplyTo: null,
            answered: null,
            ...pending.details,
          },
        },
        pending.created_at,
      );
      return Response.json({ message });
    });
  } catch (err) {
    return handleApiError(err);
  }
}
