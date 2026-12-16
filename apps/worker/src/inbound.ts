import {
  companyDomain,
  registerBounce,
  extractDomainFromEmail,
  heuristicTriage,
  withTransaction,
  triageInboundEmail,
  type BounceAnalysis,
} from '@overb2b/core';
import type { PoolClient } from 'pg';

interface Inbound {
  mailboxId: string;
  organizationId: string;
  uid: number;
  uidValidity: string;
  fromEmail: string;
  fromName: string;
  subject: string;
  bodyText: string;
  messageId: string | null;
  inReplyTo: string | null;
  sentAt: Date;
  analysis: BounceAnalysis;
}

export async function blockAddress(
  tx: PoolClient,
  org: string,
  client: string,
  email: string,
  bounce: boolean,
) {
  const status = bounce ? 'bounced' : 'unsubscribed';
  await tx.query(
    `insert into suppression_list (organization_id,client_id,email,domain,reason)
     values ($1,$2,$3,$4,$5) on conflict do nothing`,
    [org, client, email, extractDomainFromEmail(email), bounce ? 'hard_bounce' : 'unsubscribe'],
  );
  await tx.query(
    `update leads set status=$4, updated_at=now(),
       validation_status=case when $4='bounced' then 'invalid' else validation_status end
     where organization_id=$1 and client_id=$2 and lower(email)=$3 and status <> 'unsubscribed'`,
    [org, client, email, status],
  );
  await tx.query(
    `update campaign_leads cl set status=$4, locked_at=null, locked_by=null, updated_at=now()
     from leads l where cl.lead_id=l.id and l.organization_id=$1 and l.client_id=$2
       and lower(l.email)=$3 and cl.status in ('queued','in_progress','paused','replied')`,
    [org, client, email, status],
  );
  await tx.query(
    `update automation_runs r set status='exited', outcome=$4, exit_reason=$4, finished_at=now(),
       locked_at=null, locked_by=null, waiting_for_reply=false, updated_at=now()
     from leads l where r.lead_id=l.id and l.organization_id=$1 and l.client_id=$2
       and lower(l.email)=$3 and r.status in ('active','waiting')`,
    [org, client, email, status],
  );
}

async function pauseProspecting(
  tx: PoolClient,
  leadId: string,
  companyId: string | null,
  clientId: string,
  domain: string | null,
) {
  if (companyId) {
    await tx.query(
      'update companies set outreach_paused_at=coalesce(outreach_paused_at,now()) where id=$1',
      [companyId],
    );
  }
  await tx.query("update leads set status='replied',updated_at=now() where id=$1 and status='active'", [
    leadId,
  ]);
  await tx.query(
    `update campaign_leads cl set status=case when l.id=$1 then 'replied' else 'paused' end,
       locked_at=null,locked_by=null,updated_at=now()
     from leads l where cl.lead_id=l.id and (l.id=$1 or l.company_id=$2)
       and cl.status in ('queued','in_progress')`,
    [leadId, companyId],
  );
  // A reply-wait may still run its non-email branch. The send guard blocks further cold email.
  await tx.query(
    `update automation_runs r set status='exited',outcome='replied',waiting_for_reply=false,
       exit_reason=case when l.id=$1 then 'lead_replied' else 'company_replied' end,
       locked_at=null,locked_by=null,finished_at=now(),updated_at=now()
     from leads l where r.lead_id=l.id and (l.id=$1 or l.company_id=$2)
       and not (l.id=$1 and r.waiting_for_reply) and r.status in ('active','waiting')`,
    [leadId, companyId],
  );
  if (!domain) return;
  // Colleagues without a linked CNPJ still share the corporate domain.
  await tx.query(
    `update campaign_leads cl set status='paused',last_error='Um colega da mesma empresa respondeu.',
       locked_at=null,locked_by=null,updated_at=now()
     from leads l,campaigns c where cl.lead_id=l.id and c.id=cl.campaign_id and c.stop_on_domain_reply
       and l.client_id=$1 and split_part(lower(l.email),'@',2)=$2 and l.id<>$3 and cl.status in ('queued','in_progress')`,
    [clientId, domain, leadId],
  );
  await tx.query(
    `update automation_runs r set status='exited',outcome='replied',waiting_for_reply=false,exit_reason='domain_replied',
       locked_at=null,locked_by=null,finished_at=now(),updated_at=now()
     from leads l,automations a where r.lead_id=l.id and a.id=r.automation_id and a.stop_on_domain_reply
       and l.client_id=$1 and split_part(lower(l.email),'@',2)=$2 and l.id<>$3 and r.status in ('active','waiting')`,
    [clientId, domain, leadId],
  );
}

// Commit receipt, message, opt-out and holds together, before any billable call or webhook.
export async function receiveInbound(event: Inbound) {
  const { organizationId: org, mailboxId, uid, uidValidity, analysis, messageId, inReplyTo } = event;
  let email = (analysis.isBounce ? analysis.failedRecipient : event.fromEmail)?.trim().toLowerCase();
  const key = messageId ? 'id:' + messageId : 'uid:' + uidValidity + ':' + uid;
  return withTransaction(async (tx) => {
    const {
      rows: [box],
    } = await tx.query('select client_id from mailboxes where organization_id=$1 and id=$2 for update', [
      org,
      mailboxId,
    ]);
    if (!box) return null;
    const receipt = await tx.query(
      `insert into inbox_receipts (mailbox_id,source_key,provider_uid,uid_validity,outcome)
       values ($1,$2,$3,$4,'ignored') on conflict do nothing`,
      [mailboxId, key, uid, uidValidity],
    );
    if (!receipt.rowCount) return null;
    // Keep who wrote and the subject, so a person can find the original. The body is never stored here.
    const mark = (outcome: string) =>
      tx.query(
        `update inbox_receipts set outcome=$3,from_email=case when $3='review' then $4 end,
           subject=case when $3='review' then left($5,300) end,received_at=$6 where mailbox_id=$1 and source_key=$2`,
        [mailboxId, key, outcome, event.fromEmail, event.subject, event.sentAt],
      );
    if (
      messageId &&
      (
        await tx.query(
          `select 1 from messages where mailbox_id=$1 and message_id=$2
          union all select 1 from recovery_entries e join recovery_imports i on i.id=e.import_id
          where i.mailbox_id=$1 and e.message_id=$2 and i.status='applied' and e.thread_id is not null`,
          [mailboxId, messageId],
        )
      ).rowCount
    )
      return null;

    const threads = await tx.query(
      `select id,client_id,lead_id,lower(contact_email) as email,
          coalesce($3=last_message_id or $3=root_message_id or $3=any(references_chain),false) as exact
       from threads where organization_id=$1 and mailbox_id=$2
         and (lower(contact_email)=$4 or $3=last_message_id or $3=root_message_id or $3=any(references_chain))
       order by exact desc,last_message_at desc limit 2`,
      [org, mailboxId, inReplyTo, email ?? null],
    );
    const [thread, other] = threads.rows;
    // Some delivery reports only reference the original message.
    if (analysis.isBounce && !email && thread?.exact) email = thread.email as string;
    // The reference proves that a colleague or an alias is answering our message.
    const colleague = Boolean(thread && thread.email !== email);
    // A shared mailbox needs a unique history. Two equally good matches are never guessed.
    if (
      !email ||
      (other && other.exact === thread.exact) ||
      (colleague && analysis.isBounce) ||
      (thread && (!thread.client_id || (box.client_id && thread.client_id !== box.client_id)))
    ) {
      await mark('review');
      return null;
    }
    const clientId: string | null = thread?.client_id ?? box.client_id;
    if (
      !box.client_id &&
      !thread?.exact &&
      (
        await tx.query(
          'select 1 from leads where organization_id=$1 and lower(email)=$2 and client_id<>$3 limit 1',
          [org, email, clientId],
        )
      ).rowCount
    ) {
      await mark('review');
      return null;
    }
    if (!clientId) {
      await mark('review');
      return null;
    }
    const {
      rows: [target],
    } = await tx.query(
      `select c.name, c.alert_webhook_url, coalesce(c.payer_overroi_sub,o.owner_overroi_sub) as payer,
              l.id as lead_id, l.company_id
       from clients c join organizations o on o.id=c.organization_id
       left join leads l on l.organization_id=c.organization_id and l.client_id=c.id
         and case when $4::bigint is null then lower(l.email)=$3 else l.id=$4 end
       where c.organization_id=$1 and c.id=$2`,
      [org, clientId, email, colleague ? thread.lead_id : null],
    );
    if (!target || (!colleague && thread?.lead_id && thread.lead_id !== target.lead_id)) {
      await mark('review');
      return null;
    }
    if (!thread && !target.lead_id) {
      // Someone from a prospected company wrote a new message. Show it instead of losing it.
      const domain = companyDomain(email);
      const related =
        domain &&
        !analysis.isBounce &&
        (
          await tx.query(
            "select 1 from leads where client_id=$1 and split_part(lower(email),'@',2)=$2 limit 1",
            [clientId, domain],
          )
        ).rowCount;
      if (related) await mark('review');
      return null;
    }
    await mark('applied');
    if (analysis.isBounce) {
      await registerBounce(tx, { organizationId: org, clientId, mailboxId });
      if (analysis.isHardBounce) await blockAddress(tx, org, clientId, email, true);
      return null;
    }

    const initial = heuristicTriage(event.subject, event.bodyText, email);
    if (analysis.isOutOfOffice) {
      Object.assign(initial, {
        category: 'ooo',
        summary: 'Resposta automática de ausência.',
        suggestedReply: null,
      });
    }
    const threadId: string =
      thread?.id ??
      (
        await tx.query(
          `insert into threads (organization_id,client_id,mailbox_id,lead_id,contact_email,contact_name,
        subject,root_message_id,last_message_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
          [
            org,
            clientId,
            mailboxId,
            target.lead_id,
            email,
            event.fromName,
            event.subject,
            messageId,
            event.sentAt,
          ],
        )
      ).rows[0].id;
    const {
      rows: [message],
    } = await tx.query(
      `insert into messages (thread_id,organization_id,mailbox_id,direction,from_email,to_email,subject,
         body_text,message_id,in_reply_to,provider_uid,sent_at)
       select $1,$2,id,'inbound',$4,email,$5,$6,$7,$8,$9,$10 from mailboxes where id=$3 returning id`,
      [
        threadId,
        org,
        mailboxId,
        email,
        event.subject,
        event.bodyText,
        messageId,
        inReplyTo,
        uid,
        event.sentAt,
      ],
    );
    await tx.query(
      `update threads set last_message_id=coalesce($2,last_message_id),
        references_chain=case when $2::text is null then references_chain else array_append(references_chain,$2) end,
        ai_category=$3,ai_confidence=$4,ai_summary=$5,ai_suggested_reply=$6,
        is_unread=true,last_message_at=greatest(last_message_at,$7),updated_at=now() where id=$1`,
      [
        threadId,
        messageId,
        initial.category,
        initial.confidence,
        initial.summary,
        initial.suggestedReply,
        event.sentAt,
      ],
    );
    if (analysis.isOutOfOffice || initial.category === 'ooo') return null;
    if (target.lead_id)
      await pauseProspecting(tx, target.lead_id, target.company_id, clientId, companyDomain(email));
    const addresses = Array.from(new Set([email, thread?.email ?? email])) as string[];
    if (initial.category === 'unsubscribe')
      for (const address of addresses) await blockAddress(tx, org, clientId, address, false);
    await tx.query(
      `insert into daily_stats (organization_id,client_id,mailbox_id,stat_date,replies_received)
       values ($1,$2,$3,current_date,1) on conflict (mailbox_id,stat_date)
       do update set replies_received=daily_stats.replies_received+1`,
      [org, clientId, mailboxId],
    );
    if (initial.category === 'unsubscribe') return null;
    return {
      threadId,
      messageRowId: message.id,
      clientId,
      leadId: target.lead_id,
      addresses,
      clientName: target.name,
      payerSub: target.payer,
      webhook: target.alert_webhook_url,
    };
  });
}

export async function classifyReceived(
  event: Inbound,
  target: NonNullable<Awaited<ReturnType<typeof receiveInbound>>>,
) {
  const { organizationId, fromEmail, subject, bodyText } = event;
  const result = await triageInboundEmail({
    fromEmail,
    subject,
    bodyText,
    clientName: target.clientName,
    context: { organizationId, clientId: target.clientId, payerSub: target.payerSub },
  });
  const hot = result.category === 'interested' || result.category === 'info_requested';
  return withTransaction(async (tx) => {
    if (result.category === 'unsubscribe') {
      for (const address of target.addresses)
        await blockAddress(tx, organizationId, target.clientId, address, false);
    }
    const updated = await tx.query(
      `update threads t set ai_category=$2,ai_confidence=$3,ai_summary=$4,ai_suggested_reply=$5,updated_at=now()
       where id=$1 and ai_category<>'unsubscribe' and client_id=$6
         and not exists(select 1 from messages m where m.thread_id=t.id and m.id>$7)`,
      [
        target.threadId,
        result.category,
        result.confidence,
        result.summary,
        hot ? result.suggestedReply : null,
        target.clientId,
        target.messageRowId,
      ],
    );
    if (!hot || !updated.rowCount) return null;
    await tx.query(
      `update daily_stats set interested_replies=interested_replies+1
      where mailbox_id=$1 and stat_date=current_date`,
      [event.mailboxId],
    );
    return result;
  });
}
