import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import {
  analyzeInboundEmail,
  assertSafeWebhookUrl,
  decryptJson,
  extractDomainFromEmail,
  normalizeMessageId,
  query,
  triageInboundEmail,
  type MailboxCredentials,
  type OrganizationIntegrationSettings,
} from '@overb2b/core';
import { notifyAutomationLeadReplied } from './automation-engine.js';

const MAX_BOUNCE_RATE = Number(process.env.MAX_BOUNCE_RATE_PERCENT || 2.0);
const WARMUP_HEADER = 'x-overb2b-warmup';

interface MailboxRow {
  id: string;
  organization_id: string;
  client_id: string | null;
  email: string;
  credentials_enc: string;
  last_imap_uid: string;
  settings_enc: string | null;
  client_name: string | null;
  alert_webhook_url: string | null;
  payer_overroi_sub: string | null;
}

async function sendHotLeadWebhook(
  webhookUrl: string,
  payload: {
    clientName: string;
    leadEmail: string;
    subject: string;
    category: string;
    summary: string;
  },
): Promise<void> {
  try {
    const safeUrl = await assertSafeWebhookUrl(webhookUrl);
    await fetch(safeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'overb2b.hot_reply',
        text: `🔥 [OverB2B - ${payload.clientName}] Novo lead ${payload.category}: ${payload.leadEmail}\nAssunto: ${payload.subject}\nResumo IA: ${payload.summary}`,
        data: payload,
      }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch (err) {
    console.warn('[Webhook] Falha ao notificar lead quente:', err instanceof Error ? err.message : String(err));
  }
}

export async function syncSingleMailboxImap(mb: MailboxRow): Promise<number> {
  if (String(process.env.DRY_RUN_MODE || '').toLowerCase() === 'true') {
    return 0;
  }

  const creds = decryptJson<MailboxCredentials>(mb.credentials_enc);
  if (!creds.imapHost) return 0;

  const orgSettings: OrganizationIntegrationSettings = mb.settings_enc
    ? decryptJson<OrganizationIntegrationSettings>(mb.settings_enc)
    : {};

  const client = new ImapFlow({
    host: creds.imapHost,
    port: creds.imapPort || 993,
    secure: creds.imapSecure !== false,
    auth: {
      user: creds.username,
      pass: creds.password,
    },
    logger: false,
  });

  let processed = 0;

  try {
    await client.connect();

    // 1. Rescue OverB2B warmup emails from Spam/Junk folder back to INBOX (natural engagement signal)
    const folders = await client.list();
    const spamFolder = folders.find(
      (f) =>
        f.specialUse === '\\Junk' ||
        /spam|junk|lixo/i.test(f.path),
    );

    if (spamFolder) {
      const spamLock = await client.getMailboxLock(spamFolder.path);
      try {
        const searchRes = await client.search({ header: { [WARMUP_HEADER]: '1' } });
        const spamUids = Array.isArray(searchRes) ? searchRes : [];
        if (spamUids.length > 0) {
          await client.messageMove(spamUids, 'INBOX', { uid: true });
          await query(
            `update warmup_logs
             set status = 'rescued_from_spam'
             where to_mailbox_id = $1 and status = 'sent' and created_at > now() - interval '24 hours'`,
            [mb.id],
          );
        }
      } catch {
        // Some IMAP servers reject custom header search in Junk — skip safely
      } finally {
        spamLock.release();
      }
    }

    // 2. Sync INBOX new messages since last_imap_uid
    const lock = await client.getMailboxLock('INBOX');
    let maxUid = Number(mb.last_imap_uid || 0);

    try {
      const uidRange = maxUid > 0 ? `${maxUid + 1}:*` : '1:*';
      const statusInfo = await client.status('INBOX', { messages: true, uidNext: true });
      if (!statusInfo.messages || (maxUid > 0 && statusInfo.uidNext && maxUid + 1 >= statusInfo.uidNext)) {
        await query(`update mailboxes set last_synced_at = now() where id = $1`, [mb.id]);
        return 0;
      }

      // On first sync of an existing inbox, cap lookback to last 30 messages
      const fetchRange =
        maxUid === 0 && statusInfo.messages > 30
          ? `${statusInfo.messages - 29}:*`
          : uidRange;
      const useUid = maxUid > 0;

      for await (const msg of client.fetch(fetchRange, { uid: true, source: true }, { uid: useUid })) {
        if (msg.uid <= maxUid) continue;
        if (msg.uid > maxUid) maxUid = msg.uid;
        if (!msg.source) continue;

        const parsed = await simpleParser(msg.source);
        const fromEmail = parsed.from?.value?.[0]?.address?.toLowerCase() || '';
        const fromName = parsed.from?.value?.[0]?.name || fromEmail;
        if (!fromEmail || fromEmail === mb.email.toLowerCase()) continue;

        const subject = parsed.subject || '(Sem assunto)';
        const bodyText = (parsed.text || '').trim() || '(Sem conteúdo de texto)';
        const messageId = normalizeMessageId(parsed.messageId);
        const inReplyTo = normalizeMessageId(parsed.inReplyTo);

        // Skip warmup peer messages from polluting Unibox
        const isWarmupHeader = Boolean(parsed.headers.get(WARMUP_HEADER));
        if (isWarmupHeader) {
          await client.messageFlagsAdd(msg.uid, ['\\Seen', '\\Flagged'], { uid: true }).catch(() => {});
          continue;
        }

        // Analyze bounce / OOO
        const bounceCheck = analyzeInboundEmail({
          fromEmail,
          subject,
          bodyText,
          headers: {
            'auto-submitted': String(parsed.headers.get('auto-submitted') || ''),
          },
        });

        if (bounceCheck.isBounce) {
          await handleBounceDetected(mb, bounceCheck.failedRecipient, subject, bodyText);
          processed += 1;
          continue;
        }

        // Find matching lead or thread
        const leadRes = await query<{
          id: string;
          client_id: string;
          email: string;
          first_name: string | null;
          last_name: string | null;
        }>(
          `select id, client_id, email, first_name, last_name
           from leads
           where organization_id = $1 and lower(email) = $2
           limit 1`,
          [mb.organization_id, fromEmail],
        );
        const lead = leadRes.rows[0];

        // Match existing thread via In-Reply-To or contact email
        const threadRes = await query<{ id: string; campaign_id: string | null; references_chain: string[] }>(
          `select id, campaign_id, references_chain
           from threads
           where organization_id = $1
             and mailbox_id = $2
             and (
               ($3::text is not null and ($3 = last_message_id or $3 = root_message_id or $3 = any(references_chain)))
               or lower(contact_email) = $4
             )
           order by last_message_at desc
           limit 1`,
          [mb.organization_id, mb.id, inReplyTo, fromEmail],
        );

        // Only pull emails related to known leads/threads to keep Unibox focused on B2B outreach
        if (!lead && threadRes.rows.length === 0) {
          continue;
        }

        const triage = await triageInboundEmail({
          fromEmail,
          subject,
          bodyText,
          clientName: mb.client_name || undefined,
          context: {
            organizationId: mb.organization_id,
            clientId: lead?.client_id ?? mb.client_id,
            payerSub: mb.payer_overroi_sub,
          },
        });

        let threadId = threadRes.rows[0]?.id;
        if (!threadId) {
          const inserted = await query<{ id: string }>(
            `insert into threads (
               organization_id, client_id, mailbox_id, lead_id,
               contact_email, contact_name, subject, root_message_id, last_message_id, references_chain,
               ai_category, ai_confidence, ai_summary, ai_suggested_reply, is_unread, last_message_at
             ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, true, now())
             returning id`,
            [
              mb.organization_id,
              lead?.client_id ?? mb.client_id,
              mb.id,
              lead?.id ?? null,
              fromEmail,
              fromName,
              subject,
              messageId,
              messageId,
              messageId ? [messageId] : [],
              triage.category,
              triage.confidence,
              triage.summary,
              triage.suggestedReply,
            ],
          );
          threadId = inserted.rows[0].id;
        } else {
          const newChain = Array.from(
            new Set([...(threadRes.rows[0].references_chain || []), ...(messageId ? [messageId] : [])]),
          );
          await query(
            `update threads
             set last_message_id = coalesce($2, last_message_id),
                 references_chain = $3,
                 ai_category = $4,
                 ai_confidence = $5,
                 ai_summary = $6,
                 ai_suggested_reply = coalesce($7, ai_suggested_reply),
                 is_unread = true,
                 last_message_at = now(),
                 updated_at = now()
             where id = $1`,
            [
              threadId,
              messageId,
              newChain,
              triage.category,
              triage.confidence,
              triage.summary,
              triage.suggestedReply,
            ],
          );
        }

        await query(
          `insert into messages (
             thread_id, organization_id, mailbox_id, direction, from_email, to_email,
             subject, body_text, message_id, in_reply_to, provider_uid, sent_at
           ) values ($1, $2, $3, 'inbound', $4, $5, $6, $7, $8, $9, $10, now())
           on conflict (mailbox_id, message_id) where message_id is not null do nothing`,
          [
            threadId,
            mb.organization_id,
            mb.id,
            fromEmail,
            mb.email,
            subject,
            bodyText,
            messageId,
            inReplyTo,
            msg.uid,
          ],
        );

        // Stop sequence immediately on real human reply (not OOO)
        if (!bounceCheck.isOutOfOffice && lead) {
          const newLeadStatus = triage.category === 'unsubscribe' ? 'unsubscribed' : 'replied';
          await query(`update leads set status = $2, updated_at = now() where id = $1`, [
            lead.id,
            newLeadStatus,
          ]);
          await query(
            `update campaign_leads
             set status = $2, locked_at = null, locked_by = null, updated_at = now()
             where lead_id = $1 and status in ('queued', 'in_progress')`,
            [lead.id, newLeadStatus],
          );

          // Wake up or stop any visual automation flow waiting on this lead
          await notifyAutomationLeadReplied(mb.organization_id, lead.id);

          // Also stop same-domain leads if campaign has stop_on_domain_reply enabled
          const replyDomain = extractDomainFromEmail(fromEmail);
          if (replyDomain && !['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com'].includes(replyDomain)) {
            await query(
              `update campaign_leads cl
               set status = 'paused', updated_at = now()
               from campaigns c, leads l
               where cl.campaign_id = c.id
                 and cl.lead_id = l.id
                 and c.organization_id = $1
                 and c.client_id = $2
                 and c.stop_on_domain_reply = true
                 and cl.status in ('queued', 'in_progress')
                 and lower(split_part(l.email, '@', 2)) = $3`,
              [mb.organization_id, lead.client_id, replyDomain],
            );
          }

          if (triage.category === 'unsubscribe') {
            await query(
              `insert into suppression_list (organization_id, client_id, email, domain, reason)
               values ($1, $2, $3, $4, 'unsubscribe')
               on conflict do nothing`,
              [mb.organization_id, lead.client_id, fromEmail, replyDomain],
            );
          }

          await query(
            `insert into daily_stats (organization_id, client_id, mailbox_id, stat_date, replies_received, interested_replies)
             values ($1, $2, $3, current_date, 1, $4)
             on conflict (mailbox_id, stat_date)
             do update set
               replies_received = daily_stats.replies_received + 1,
               interested_replies = daily_stats.interested_replies + excluded.interested_replies`,
            [
              mb.organization_id,
              lead.client_id,
              mb.id,
              triage.category === 'interested' || triage.category === 'info_requested' ? 1 : 0,
            ],
          );

          // Notify agency/client webhook for hot leads
          const webhookUrl = mb.alert_webhook_url || orgSettings.defaultWebhookUrl;
          if (
            webhookUrl &&
            (triage.category === 'interested' || triage.category === 'info_requested')
          ) {
            await sendHotLeadWebhook(webhookUrl, {
              clientName: mb.client_name || 'OverB2B',
              leadEmail: fromEmail,
              subject,
              category: triage.category,
              summary: triage.summary,
            });
          }
        }

        processed += 1;
      }

      await query(
        `update mailboxes set last_imap_uid = $2, last_synced_at = now(), last_error = null where id = $1`,
        [mb.id, maxUid],
      );
    } finally {
      lock.release();
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error(`[IMAP] Erro sincronizando ${mb.email}:`, errMsg);
    await query(
      `update mailboxes set last_synced_at = now(), last_error = $2 where id = $1`,
      [mb.id, `IMAP: ${errMsg.slice(0, 300)}`],
    );
  } finally {
    await client.logout().catch(() => {});
  }

  return processed;
}

async function handleBounceDetected(
  mb: MailboxRow,
  failedRecipient: string | null,
  _subject: string,
  _bodyText: string,
): Promise<void> {
  // Update mailbox bounce stats & trip circuit breaker if needed
  await query(
    `update mailboxes
     set bounced_total = bounced_total + 1,
         bounce_rate = case when sent_total > 0 then round(((bounced_total + 1)::numeric / sent_total::numeric) * 100, 2) else 0 end,
         status = case
           when sent_total >= 20 and (((bounced_total + 1)::numeric / sent_total::numeric) * 100) >= $2
           then 'paused_bounce'
           else status
         end,
         updated_at = now()
     where id = $1`,
    [mb.id, MAX_BOUNCE_RATE],
  );

  await query(
    `insert into daily_stats (organization_id, client_id, mailbox_id, stat_date, bounces)
     values ($1, $2, $3, current_date, 1)
     on conflict (mailbox_id, stat_date)
     do update set bounces = daily_stats.bounces + 1`,
    [mb.organization_id, mb.client_id, mb.id],
  );

  if (failedRecipient) {
    const domain = extractDomainFromEmail(failedRecipient);
    await query(
      `update leads set status = 'bounced', validation_status = 'invalid', updated_at = now()
       where organization_id = $1 and lower(email) = $2`,
      [mb.organization_id, failedRecipient],
    );
    await query(
      `update campaign_leads cl
       set status = 'bounced', locked_at = null, locked_by = null, updated_at = now()
       from leads l
       where cl.lead_id = l.id and l.organization_id = $1 and lower(l.email) = $2`,
      [mb.organization_id, failedRecipient],
    );
    await query(
      `update automation_runs ar
       set status = 'exited', outcome = 'bounced', exit_reason = 'hard_bounce',
           waiting_for_reply = false, finished_at = now(), updated_at = now()
       from leads l
       where ar.lead_id = l.id and l.organization_id = $1 and lower(l.email) = $2
         and ar.status in ('active', 'waiting')`,
      [mb.organization_id, failedRecipient],
    );
    await query(
      `insert into suppression_list (organization_id, client_id, email, domain, reason)
       values ($1, null, $2, $3, 'hard_bounce')
       on conflict do nothing`,
      [mb.organization_id, failedRecipient, domain],
    );
  }
}

export async function syncAllActiveMailboxesImap(): Promise<number> {
  const res = await query<MailboxRow>(
    `select
       m.id, m.organization_id, m.client_id, m.email, m.credentials_enc, m.last_imap_uid,
       o.settings_enc,
       c.name as client_name,
       c.alert_webhook_url,
       coalesce(c.payer_overroi_sub, o.owner_overroi_sub) as payer_overroi_sub
     from mailboxes m
     join organizations o on o.id = m.organization_id
     left join clients c on c.id = m.client_id
     where m.status in ('warming', 'ready', 'active')
       and coalesce(o.overroi_account_status, 'active') <> 'blocked'
     order by coalesce(m.last_synced_at, '1970-01-01'::timestamptz) asc
     limit 25`,
  );

  let total = 0;
  for (const mb of res.rows) {
    total += await syncSingleMailboxImap(mb);
  }
  return total;
}
