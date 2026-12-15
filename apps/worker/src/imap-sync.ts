import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import {
  analyzeInboundEmail,
  assertSafeWebhookUrl,
  decryptJson,
  normalizeMessageId,
  query,
  type MailboxCredentials,
  type OrganizationIntegrationSettings,
} from '@overb2b/core';
import { classifyReceived, receiveInbound } from './inbound.js';
import { notifyAutomationLeadReplied } from './automation-engine.js';

const WARMUP_HEADER = 'x-overb2b-warmup';

interface MailboxRow {
  id: string;
  organization_id: string;
  client_id: string | null;
  email: string;
  credentials_enc: string;
  last_imap_uid: string;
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
    const warmupUids: number[] = [];

    try {
      const uidRange = maxUid > 0 ? `${maxUid + 1}:*` : '1:*';
      const statusInfo = await client.status('INBOX', { messages: true, uidNext: true, uidValidity: true });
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
          // IMAP commands cannot run inside the fetch iterator.
          warmupUids.push(msg.uid);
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

        const event = {
          mailboxId: mb.id, organizationId: mb.organization_id, uid: msg.uid,
          uidValidity: String(statusInfo.uidValidity), fromEmail, fromName, subject, bodyText,
          messageId, inReplyTo, sentAt: msg.internalDate instanceof Date ? msg.internalDate : new Date(),
          analysis: bounceCheck,
        };
        const target = await receiveInbound(event);
        if (!target) continue;
        processed += 1;
        if (target.leadId) await notifyAutomationLeadReplied(mb.organization_id, target.leadId);
        const triage = await classifyReceived(event, target);
        const webhookUrl = target.webhook || orgSettings.defaultWebhookUrl;
        if (triage && webhookUrl) {
          await sendHotLeadWebhook(webhookUrl, {
            clientName: target.clientName, leadEmail: fromEmail, subject,
            category: triage.category, summary: triage.summary,
          });
        }
      }

      if (warmupUids.length) {
        await client.messageFlagsAdd(warmupUids, ['\\Seen', '\\Flagged'], { uid: true }).catch(() => {});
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
       o.settings_enc
     from mailboxes m
     join organizations o on o.id = m.organization_id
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
