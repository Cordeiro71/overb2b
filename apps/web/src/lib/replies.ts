import type { PoolClient } from 'pg';

/** What a reserved reply needs to be registered later, by the server or by a person who checked the sent folder. */
export interface ReservedReply {
  smtpMessageId: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  inReplyTo: string | null;
  /** The newest message when the person answered. A later one keeps the conversation unread. */
  answered: string | null;
  [detail: string]: unknown;
}

type Pending = { request_key: string; item_key: string; details: ReservedReply; created_at: Date };

/** The reply left. Stores the message and closes the item of the daily queue it answered. */
export async function registerReply(
  tx: Pick<PoolClient, 'query'>,
  organizationId: string,
  threadId: string,
  pending: Pending,
  sentAt = new Date(),
) {
  const d = pending.details;
  const { rows } = await tx.query(
    `insert into messages (thread_id,organization_id,mailbox_id,direction,from_email,to_email,
       subject,body_text,message_id,in_reply_to,sent_at)
     select id,organization_id,mailbox_id,'outbound',$3,$4,$5,$6,$7,$8,$9 from threads
     where id=$1 and organization_id=$2 returning *`,
    [threadId, organizationId, d.from, d.to, d.subject, d.text, d.smtpMessageId, d.inReplyTo, sentAt],
  );
  await tx.query(
    `update threads set is_unread=case when last_message_id is not distinct from $3 then false else is_unread end,
       last_message_id=$2,references_chain=array_append(references_chain,$2),
       last_message_at=greatest(last_message_at,$4),updated_at=now()
     where id=$1`,
    [threadId, d.smtpMessageId, d.answered, sentAt],
  );
  const queued = /^[mc]:/.test(pending.item_key);
  if (pending.item_key.startsWith('c:'))
    await tx.query(
      "update commitments set status='done',updated_at=now() where id=$1 and organization_id=$2 and status='open'",
      [pending.item_key.split(':')[1], organizationId],
    );
  await tx.query(
    `update recovery_actions set action=$3,created_at=$5,
       details=(details-'text')||jsonb_build_object('outbound',$4::text)
     where organization_id=$1 and request_key=$2 and action='reply_pending'`,
    [organizationId, pending.request_key, queued ? 'reply' : 'answer', rows[0].id, sentAt],
  );
  return rows[0];
}
