import { randomUUID } from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { isFirstTest } from './first-test-mail.js';
import {
  query,
  withTransaction,
  decryptJson,
  normalizeMessageId,
  stageHistory,
  type HistoryJob,
  type HistoryEntry,
  type MailboxCredentials,
} from '@overb2b/core';

type Cursor = { partial?: boolean; folder?: string; sent?: string; lastUid?: number; validity?: string };
type Job = HistoryJob & {
  credentials_enc: string;
  email: string;
  include_sent: boolean;
  cursor_data: Cursor;
};
type Reader = Pick<
  ImapFlow,
  'connect' | 'logout' | 'list' | 'getMailboxLock' | 'status' | 'search' | 'fetchAll' | 'fetch'
>;
const batchSize = 100;

function reader(creds: MailboxCredentials): Reader {
  if (!creds.imapHost) throw new Error('IMAP');
  const client = new ImapFlow({
    host: creds.imapHost,
    port: creds.imapPort || 993,
    secure: creds.imapSecure !== false,
    auth: { user: creds.username, pass: creds.password },
    logger: false,
    socketTimeout: 45000,
  });
  client.on('error', () => client.close());
  return client;
}

// One bounded read per tick. An expired or cancelled lease cannot publish a late batch.
export async function processHistoryBatch(createReader = reader) {
  await withTransaction(async (tx) => {
    const expired =
      await tx.query(`update recovery_imports set status='cancelled',cursor_data='{}',updated_at=now()
      where status in ('preview','failed') and updated_at<now()-interval '24 hours' returning id`);
    if (expired.rowCount)
      await tx.query('delete from recovery_entries where import_id=any($1::bigint[])', [
        expired.rows.map((j) => j.id),
      ]);
  });
  const token = randomUUID();
  const {
    rows: [job],
  } = await query<Job>(
    `with pending as (
      select i.id from recovery_imports i join organizations o on o.id=i.organization_id
      where i.source='imap' and (i.status='queued' or (i.status='reading' and i.lease_until<now()))
        and coalesce(o.overroi_account_status,'active')<>'blocked'
      order by i.updated_at limit 1 for update of i skip locked
    )
    update recovery_imports i set status='reading',lease_key=$1,lease_until=now()+interval '5 minutes',updated_at=now()
    from pending p,mailboxes m where i.id=p.id and i.mailbox_id=m.id
    returning i.*,m.email,m.credentials_enc`,
    [token],
  );
  if (!job) return false;
  let client: Reader | undefined;
  try {
    const valid = await query(
      `select 1 from mailboxes m join clients c on c.id=m.client_id and c.organization_id=m.organization_id
      join recovery_imports i on i.mailbox_id=m.id join users u on u.id=i.requested_by
      where m.id=$1 and m.client_id=$2 and m.organization_id=$3 and i.id=$4 and c.status='active'
        and u.is_active and u.role in ('owner','admin')`,
      [job.mailbox_id, job.client_id, job.organization_id, job.id],
    );
    if (!valid.rowCount) throw new Error('scope');
    if (createReader === reader && process.env.DRY_RUN_MODE?.toLowerCase() === 'true')
      throw new Error('dry');
    client = createReader(decryptJson<MailboxCredentials>(job.credentials_enc));
    await client.connect();
    const cursor = job.cursor_data;
    if (!cursor.folder) {
      cursor.folder = 'INBOX';
      if (job.include_sent) {
        const folders = await client.list();
        cursor.sent = (
          folders.find((f) => f.specialUse === '\\Sent') ||
          folders.find((f) =>
            /^(sent|sent items|sent mail|enviados|itens enviados|mensagens enviadas)$/i.test(f.name),
          )
        )?.path;
      }
    }
    const sent = cursor.folder !== 'INBOX';
    const lock = await client.getMailboxLock(cursor.folder, { readOnly: true });
    try {
      const status = await client.status(cursor.folder, { uidValidity: true });
      const validity = String(status.uidValidity);
      if (cursor.validity && cursor.validity !== validity) throw new Error('validity');
      // IMAP SEARCH uses date-only boundaries. Filter the exact timestamp before staging.
      const found = await client.search(
        {
          since: new Date(job.since_at.getTime() - 86400000),
          before: new Date(job.until_at.getTime() + 86400000),
          uid: (cursor.lastUid || 0) + 1 + ':*',
        },
        { uid: true },
      );
      if (!Array.isArray(found)) throw new Error('search');
      const uids = found.filter((id) => id > (cursor.lastUid || 0)).sort((a, b) => a - b);
      const batch = uids.slice(0, batchSize);
      const headers = batch.length
        ? await client.fetchAll(
            batch,
            { uid: true, envelope: true, size: true, internalDate: true },
            { uid: true },
          )
        : [];
      if (sent && headers.length !== batch.length) cursor.partial = true;
      const contacts = new Map<number, string>();
      for (const m of headers) {
        const from = m.envelope?.from?.[0]?.address?.toLowerCase();
        const to = m.envelope?.to;
        const email = sent
          ? to?.length === 1 && from === job.email.toLowerCase()
            ? to[0].address?.toLowerCase()
            : null
          : from;
        if (sent && (!email || !m.size || m.size > 2_000_000)) cursor.partial = true;
        if (email && email !== job.email.toLowerCase() && m.size && m.size <= 2_000_000)
          contacts.set(m.uid, email);
      }
      const known = await query<{ email: string }>(
        `select lower(email) email from leads
        where organization_id=$1 and client_id=$2 and lower(email)=any($3::text[])
        union select lower(contact_email) from threads where organization_id=$1 and client_id=$2
          and mailbox_id=$4 and lower(contact_email)=any($3::text[])`,
        [job.organization_id, job.client_id, [...contacts.values()], job.mailbox_id],
      );
      const allowed = new Set(known.rows.map((r) => r.email));
      const selected = [...contacts].filter(([, email]) => allowed.has(email)).map(([uid]) => uid);
      const entries: HistoryEntry[] = [];
      let received = 0;
      if (selected.length)
        for await (const m of client.fetch(
          selected,
          { source: true, uid: true, internalDate: true },
          { uid: true },
        )) {
          if (!m.source || !m.internalDate || !contacts.has(m.uid)) continue;
          received++;
          const mail = await simpleParser(m.source, { skipImageLinks: true, skipTextToHtml: true });
          if (mail.headers.has('x-overb2b-warmup') || isFirstTest(mail)) continue;
          entries.push({
            email: contacts.get(m.uid)!,
            date: mail.date || new Date(m.internalDate),
            direction: sent ? 'outbound' : 'inbound',
            subject: mail.subject || '(Sem assunto)',
            body: mail.text?.trim() || (sent ? '[Mensagem sem texto]' : ''),
            messageId: normalizeMessageId(mail.messageId),
            inReplyTo: normalizeMessageId(mail.inReplyTo),
            automatic: /^auto-/i.test(String(mail.headers.get('auto-submitted') || '')),
          });
        }
      if (sent && received !== selected.length) cursor.partial = true;
      const more = uids.length > batch.length;
      const next: Cursor = more
        ? { ...cursor, lastUid: batch.at(-1), validity }
        : !sent && cursor.sent
          ? { folder: cursor.sent }
          : {};
      await withTransaction(async (tx) => {
        const active = await tx.query(
          `select 1 from recovery_imports i join mailboxes b on b.id=i.mailbox_id
          where i.id=$1 and i.lease_key=$2 and i.status='reading' and b.client_id=i.client_id and b.organization_id=i.organization_id
          for update of i`,
          [job.id, token],
        );
        if (!active.rowCount) return;
        const count = await stageHistory(tx, job, entries);
        await tx.query(
          `update recovery_imports set scanned=scanned+$2,processed=processed+$3,
          skipped=skipped+($2::int-$3::int),cursor_data=$4,status=$5,sent_covered=$6,lease_key=null,lease_until=null,updated_at=now()
          where id=$1`,
          [
            job.id,
            batch.length,
            count,
            JSON.stringify(next),
            next.folder ? 'queued' : 'preview',
            sent && !more && !cursor.partial,
          ],
        );
      });
    } finally {
      lock.release();
    }
    return true;
  } catch (e) {
    const key = e instanceof Error ? e.message : '';
    const message =
      key === 'dry'
        ? 'IMAP indisponível no modo de simulação. Use um CSV.'
        : key === 'validity'
          ? 'A pasta foi recriada. Cancele e inicie uma nova leitura.'
          : key === 'scope'
            ? 'Confira as permissões e o vínculo da caixa.'
            : 'Falha na leitura. Confira o acesso IMAP e tente novamente.';
    await query(
      `update recovery_imports set status='failed',error=$3,lease_key=null,updated_at=now()
      where id=$1 and lease_key=$2`,
      [job.id, token, message],
    );
    return false;
  } finally {
    if (client) await client.logout().catch(() => {});
  }
}
