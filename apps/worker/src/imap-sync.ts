import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { isFirstTest } from './first-test-mail.js';
import {
  analyzeInboundEmail,
  assertSafeWebhookUrl,
  decryptJson,
  isWarmupMessage,
  normalizeMessageId,
  query,
  type MailboxCredentials,
  type OrganizationIntegrationSettings,
} from '@overb2b/core';
import { classifyReceived, receiveInbound } from './inbound.js';
import { notifyAutomationLeadReplied } from './automation-engine.js';

const WARMUP_HEADER = 'x-overb2b-warmup';
const MAX_ATTEMPTS = 5;
// Messages that failed to process, by mailbox and UID. Give up after a few tries instead of blocking the inbox.
const attempts = new Map<string, number>();

interface MailboxRow {
  id: string;
  organization_id: string;
  client_id: string | null;
  email: string;
  credentials_enc: string;
  last_imap_uid: string;
  imap_uid_validity: string | null;
  warmup_filter: string | null;
  settings_enc: string | null;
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
      redirect: 'error',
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

function reportType(header: unknown): string {
  const h = header as { value?: string; params?: Record<string, string> } | string | undefined;
  if (!h || typeof h === 'string') return h || '';
  return `${h.value || ''}; report-type=${h.params?.['report-type'] || ''}`;
}

/** Records where each warmup message really landed. About a third gets a natural reply some time later. */
export async function recordWarmupArrival(
  mailboxId: string,
  messageIds: (string | null)[],
  landed: 'inbox' | 'spam',
): Promise<void> {
  const ids = messageIds.filter(Boolean);
  if (!ids.length) return;
  await query(
    `update warmup_logs set landed=$3,status=case when $3='spam' then 'rescued_from_spam' else 'delivered' end,
       reply_due_at=case when random()<0.35 then now()+(10+random()*230)*interval '1 minute' end
     where to_mailbox_id=$1 and message_id=any($2::text[]) and status='sent'`,
    [mailboxId, ids, landed],
  );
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
    socketTimeout: 60_000,
  });
  // Without a listener, a dropped connection ends the whole process.
  client.on('error', () => client.close());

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
        const searchRes = await client.search({ header: { [WARMUP_HEADER]: '1' } }, { uid: true });
        const spamUids = Array.isArray(searchRes) ? searchRes : [];
        if (spamUids.length > 0) {
          const found = await client.fetchAll(spamUids, { uid: true, envelope: true }, { uid: true });
          await client.messageMove(spamUids, 'INBOX', { uid: true });
          await recordWarmupArrival(
            mb.id,
            found.map((m) => normalizeMessageId(m.envelope?.messageId)),
            'spam',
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
    const warmupUids: number[] = [];
    const warmupIds: (string | null)[] = [];

    try {
      const statusInfo = await client.status('INBOX', { messages: true, uidNext: true, uidValidity: true });
      const validity = String(statusInfo.uidValidity);
      // The provider recreated the folder. Old positions mean nothing, start from the recent messages again.
      if (mb.imap_uid_validity && mb.imap_uid_validity !== validity) {
        maxUid = 0;
        await query('update mailboxes set last_imap_uid=0 where id=$1', [mb.id]);
      }
      if (mb.imap_uid_validity !== validity)
        await query('update mailboxes set imap_uid_validity=$2 where id=$1', [mb.id, validity]);
      const uidRange = maxUid > 0 ? `${maxUid + 1}:*` : '1:*';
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

      for await (const msg of client.fetch(fetchRange, { uid: true, source: true, internalDate: true }, { uid: useUid })) {
        if (msg.uid <= maxUid) continue;
        if (!msg.source) {
          maxUid = msg.uid;
          continue;
        }
        const attempt = mb.id + ':' + validity + ':' + msg.uid;
        try {
          if (await processMessage(msg.uid, msg.source, msg.internalDate, validity)) processed += 1;
        } catch (err) {
          const tries = (attempts.get(attempt) || 0) + 1;
          console.error(`[IMAP] Falha na mensagem ${msg.uid} da caixa ${mb.id} (${tries}):`, err instanceof Error ? err.message : err);
          if (tries < MAX_ATTEMPTS) {
            attempts.set(attempt, tries);
            break; // Retry this message on the next sync. Everything before it is already saved.
          }
          await query(
            `insert into inbox_receipts(mailbox_id,source_key,provider_uid,uid_validity,outcome,from_email,subject,received_at)
             values($1,$2,$3,$4,'review',null,'Mensagem não processada. Abra a caixa de entrada.',now())
             on conflict do nothing`,
            [mb.id, 'uid:' + validity + ':' + msg.uid, msg.uid, validity],
          );
        }
        attempts.delete(attempt);
        maxUid = msg.uid;
      }

      async function processMessage(uid: number, source: Buffer, received: unknown, validity: string) {
        const parsed = await simpleParser(source);
        if (isFirstTest(parsed)) return false;
        const fromEmail = parsed.from?.value?.[0]?.address?.toLowerCase() || '';
        const fromName = parsed.from?.value?.[0]?.name || fromEmail;
        if (!fromEmail || fromEmail === mb.email.toLowerCase()) return false;

        const subject = parsed.subject || '(Sem assunto)';
        const bodyText = (parsed.text || '').trim() || '(Sem conteúdo de texto)';
        const messageId = normalizeMessageId(parsed.messageId);
        const inReplyTo = normalizeMessageId(parsed.inReplyTo);

        // Skip warmup peer messages from polluting Unibox
        const isWarmupHeader = Boolean(parsed.headers.get(WARMUP_HEADER));
        if (isWarmupHeader) {
          // IMAP commands cannot run inside the fetch iterator.
          warmupUids.push(uid);
          warmupIds.push(messageId);
          return false;
        }

        // The external warmup signs its messages with the code of this mailbox and archives them by itself.
        if (isWarmupMessage(bodyText, mb.warmup_filter)) return false;

        // Analyze bounce / OOO
        const bounceCheck = analyzeInboundEmail({
          fromEmail,
          subject,
          bodyText,
          headers: {
            'auto-submitted': String(parsed.headers.get('auto-submitted') || ''),
            'content-type': reportType(parsed.headers.get('content-type')),
            'x-failed-recipients': String(parsed.headers.get('x-failed-recipients') || ''),
          },
        });

        const event = {
          mailboxId: mb.id, organizationId: mb.organization_id, uid,
          uidValidity: validity, fromEmail, fromName, subject, bodyText,
          messageId, inReplyTo, sentAt: received instanceof Date ? received : new Date(),
          analysis: bounceCheck,
        };
        const target = await receiveInbound(event);
        if (!target) return false;
        if (target.leadId) await notifyAutomationLeadReplied(mb.organization_id, target.leadId);
        const triage = await classifyReceived(event, target);
        const webhookUrl = target.webhook || orgSettings.defaultWebhookUrl;
        if (triage && webhookUrl) {
          await sendHotLeadWebhook(webhookUrl, {
            clientName: target.clientName, leadEmail: fromEmail, subject,
            category: triage.category, summary: triage.summary,
          });
        }
        return true;
      }

      if (warmupUids.length) {
        await client.messageFlagsAdd(warmupUids, ['\\Seen', '\\Flagged'], { uid: true }).catch(() => {});
        await recordWarmupArrival(mb.id, warmupIds, 'inbox');
      }
      await query(
        `update mailboxes set last_imap_uid = greatest(last_imap_uid,$2), last_synced_at = now(), last_error = null where id = $1`,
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

export async function syncAllActiveMailboxesImap(): Promise<number> {
  const res = await query<MailboxRow>(
    `select
       m.id, m.organization_id, m.client_id, m.email, m.credentials_enc, m.last_imap_uid,
       m.imap_uid_validity, m.warmup_filter, o.settings_enc
     from mailboxes m
     join organizations o on o.id = m.organization_id
     where m.status in ('warming', 'ready', 'active', 'paused_bounce') and m.archived_at is null
       and coalesce(o.overroi_account_status, 'active') <> 'blocked'
     order by coalesce(m.last_synced_at, '1970-01-01'::timestamptz) asc
     limit 60`,
  );

  // A slow provider must not delay the other inboxes.
  let total = 0;
  const pending = [...res.rows];
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let mb = pending.shift(); mb; mb = pending.shift()) {
        const count = await syncSingleMailboxImap(mb);
        total += count;
      }
    }),
  );
  return total;
}
