import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { isOptOut } from './signals.js';
import { analyzeInboundEmail } from '../email/bounce.js';
import { storableText } from '../email/threading.js';

export type HistoryEntry = {
  email: string;
  subject: string;
  body: string;
  date: Date;
  direction: 'inbound' | 'outbound';
  messageId?: string | null;
  inReplyTo?: string | null;
  automatic?: boolean;
};

export type HistoryJob = {
  id: string;
  organization_id: string;
  client_id: string;
  mailbox_id: string;
  since_at: Date;
  until_at: Date;
  status: string;
  source: 'imap' | 'csv';
};

// Bounded RFC 4180 reader for the selected commercial export, including quoted line breaks.
export function readHistoryCsv(csv: string, mapping?: number[]): HistoryEntry[] {
  const text = csv
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  const sep = text.split('\n', 1)[0].includes(';') ? ';' : ',';
  const rows: string[][] = [];
  let fields: string[] = [],
    field = '',
    quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? '\n';
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (ch === sep || ch === '\n')) {
      fields.push(field.trim());
      field = '';
      if (ch === '\n') {
        if (fields.some(Boolean)) rows.push(fields);
        fields = [];
      }
    } else field += ch;
  }
  if (quoted || rows.length < 2 || rows.length > 1001)
    throw new Error('Use um CSV com cabeçalho e até 1.000 mensagens.');
  const headers = rows.shift()!.map((s) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, ''),
  );
  const columns = ['email', 'data', 'direcao', 'assunto', 'mensagem'];
  const indices = mapping || columns.map((s) => headers.indexOf(s));
  if (
    indices.length !== 5 ||
    new Set(indices).size !== 5 ||
    indices.some((n) => !Number.isInteger(n) || n < 0 || n >= headers.length)
  )
    throw new Error('Inclua as colunas email, data, direcao, assunto e mensagem.');
  return rows.map((values, i) => {
    const get = (s: string) => values[indices[columns.indexOf(s)]] || '';
    const raw = get('data');
    const date = new Date(/^\d{4}-\d\d-\d\d$/.test(raw) ? raw + 'T12:00:00-03:00' : raw);
    const dir = get('direcao').toLowerCase();
    const direction = ['recebida', 'inbound'].includes(dir)
      ? 'inbound'
      : ['enviada', 'outbound'].includes(dir)
        ? 'outbound'
        : null;
    if (
      values.length !== headers.length ||
      /[\r\n\0]/.test(get('assunto') + get('email')) ||
      new Date(raw.slice(0, 10) + 'T12:00:00Z').toJSON()?.slice(0, 10) !== raw.slice(0, 10) ||
      !direction ||
      !Number.isFinite(date.getTime()) ||
      !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/.test(raw) ||
      !get('mensagem') ||
      !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(get('email'))
    )
      throw new Error('Confira a data, a direção, a mensagem e o e-mail no registro ' + (i + 1) + '.');
    return {
      email: get('email').toLowerCase(),
      subject: get('assunto') || '(Sem assunto)',
      body: get('mensagem'),
      direction,
      date,
    };
  });
}

export async function stageHistory(tx: PoolClient, job: HistoryJob, entries: HistoryEntry[]) {
  const payload = entries.flatMap((row) => {
    if (!Number.isFinite(row.date.getTime()) || row.date < job.since_at || row.date > job.until_at)
      return [];
    const body = storableText(row.body.trim().slice(0, 12000));
    const subject = storableText(row.subject.slice(0, 500));
    const inbound = row.direction === 'inbound';
    const analysis = analyzeInboundEmail({ subject, bodyText: body, fromEmail: row.email });
    if (!body || (inbound && analysis.isBounce && !isOptOut(body))) return [];
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([row.email, row.direction, row.date.toISOString(), subject, body]))
      .digest('hex');
    return [
      {
        ...row,
        // The database refuses this character, and one message would stop the whole import.
        messageId: row.messageId && storableText(row.messageId),
        inReplyTo: row.inReplyTo && storableText(row.inReplyTo),
        body,
        subject,
        fingerprint,
        automatic: inbound && (analysis.isOutOfOffice || !!row.automatic),
        optout: inbound && isOptOut(body),
      },
    ];
  });
  if (!payload.length) return 0;
  const res = await tx.query(
    `insert into recovery_entries (organization_id,client_id,import_id,email,subject,body_text,sent_at,direction,
        message_id,in_reply_to,fingerprint,auto_reply,opt_out)
     select $1,$2,$3,r.email,r.subject,r.body,r.date,r.direction,r."messageId",r."inReplyTo",r.fingerprint,r.automatic,r.optout
     from jsonb_to_recordset($4::jsonb) as r(email text,subject text,body text,date timestamptz,direction text,
       "messageId" text,"inReplyTo" text,fingerprint text,automatic boolean,optout boolean)
     where not exists (select 1 from recovery_entries e join recovery_imports i on i.id=e.import_id
       where e.organization_id=$1 and e.client_id=$2 and e.email=r.email and i.mailbox_id=$5 and i.status='applied'
       and (e.fingerprint=r.fingerprint or e.message_id=r."messageId"))
       and not exists (select 1 from messages m where m.mailbox_id=$5 and m.message_id=r."messageId")
     on conflict do nothing`,
    [job.organization_id, job.client_id, job.id, JSON.stringify(payload), job.mailbox_id],
  );
  return res.rowCount || 0;
}

// Publication is atomic. Hold the mailbox lock used by live IMAP and repeat all scope checks.
export async function applyHistory(tx: PoolClient, job: HistoryJob) {
  const args = [job.organization_id, job.client_id, job.mailbox_id, job.id];
  const box = await tx.query(
    `select b.id from mailboxes b join clients c on c.id=b.client_id and c.organization_id=b.organization_id where b.organization_id=$1 and b.client_id=$2 and b.id=$3 and c.status='active' for update of b`,
    args.slice(0, 3),
  );
  if (!box.rowCount || job.status !== 'preview') throw new Error('Importação indisponível.');
  // Honor objections before making any historical conversation visible. Never enroll a lead here.
  await tx.query(
    `insert into suppression_list(organization_id,client_id,email,domain,reason)
    select distinct organization_id,client_id,email,split_part(email,'@',2),'unsubscribe'
    from recovery_entries where import_id=$1 and opt_out on conflict do nothing`,
    [job.id],
  );
  await tx.query(
    `delete from recovery_entries e where e.import_id=$4 and (
    exists(select 1 from suppression_list s where s.organization_id=$1 and (s.client_id is null or s.client_id=$2)
      and lower(s.email)=e.email) or exists(select 1 from messages m where m.mailbox_id=$3 and m.message_id=e.message_id)
    or exists(select 1 from leads l where l.organization_id=$1 and l.client_id=$2 and lower(l.email)=e.email
       and l.status in ('bounced','unsubscribed')))`,
    args,
  );
  // Prefer a unique message reference. Fall back only to the same address AND normalized subject.
  await tx.query(
    `with matches as (
      select e.id,t.id tid, (e.in_reply_to is not null and coalesce(e.in_reply_to=t.root_message_id
        or e.in_reply_to=t.last_message_id or e.in_reply_to=any(t.references_chain),false)) exact
      from recovery_entries e join threads t on t.organization_id=$1 and t.client_id=$2 and t.mailbox_id=$3
        and lower(t.contact_email)=e.email
      where e.import_id=$4 and (e.in_reply_to=t.root_message_id or e.in_reply_to=t.last_message_id
        or e.in_reply_to=any(t.references_chain) or recovery_subject(t.subject)=recovery_subject(e.subject))
    ), choice as (select id,case when count(*) filter(where exact)=1 then min(tid) filter(where exact)
        when count(*)=1 then min(tid) end tid from matches group by id)
    update recovery_entries e set thread_id=x.tid from choice x where e.id=x.id`,
    args,
  );
  // Reuse the chosen conversation for other entries from the same historical exchange.
  await tx.query(
    `with grouped as (
      select email,recovery_subject(subject) subject,min(thread_id) tid from recovery_entries
      where import_id=$1 group by 1,2 having count(distinct thread_id)=1)
    update recovery_entries e set thread_id=g.tid from grouped g where e.import_id=$1
      and e.thread_id is null and e.email=g.email and recovery_subject(e.subject)=g.subject`,
    [job.id],
  );
  await tx.query(
    `with batches as (
      select email,recovery_subject(subject) as topic,(array_agg(subject order by sent_at desc,id desc))[1] subject,
        max(sent_at) latest,(array_agg(message_id order by sent_at,id))[1] root,
        (array_agg(message_id order by sent_at desc,id desc))[1] last_id,
        coalesce(array_agg(message_id order by sent_at,id) filter(where message_id is not null),'{}') refs
      from recovery_entries where import_id=$4 and thread_id is null group by 1,2
    ), created as (
      insert into threads (organization_id,client_id,mailbox_id,lead_id,contact_email,contact_name,subject,
        last_message_at,root_message_id,last_message_id,references_chain,is_unread,history_origin)
      select $1,$2,$3,l.id,b.email,nullif(trim(concat_ws(' ',l.first_name,l.last_name)),''),b.subject,
        b.latest,b.root,b.last_id,b.refs,false,$4 from batches b
        left join leads l on l.organization_id=$1 and l.client_id=$2 and lower(l.email)=b.email
      where not exists(select 1 from threads t where t.mailbox_id=$3 and t.client_id=$2
         and lower(t.contact_email)=b.email and recovery_subject(t.subject)=b.topic)
      returning id,contact_email,subject
    )
    update recovery_entries e set thread_id=t.id from created t where e.import_id=$4 and e.thread_id is null
      and e.email=t.contact_email and recovery_subject(e.subject)=recovery_subject(t.subject)`,
    args,
  );
  await tx.query('delete from recovery_entries where import_id=$1 and thread_id is null', [job.id]);
  const applied = await tx.query(
    'select count(*)::int total from recovery_entries where import_id=$1 and thread_id is not null',
    [job.id],
  );
  await tx.query(
    `update recovery_imports set status='applied',processed=$2,skipped=scanned-$2,updated_at=now()
    where id=$1`,
    [job.id, applied.rows[0].total],
  );
}

export async function removeHistory(tx: PoolClient, job: HistoryJob) {
  await tx.query('delete from recovery_entries where import_id=$1', [job.id]);
  if (job.status === 'applied') {
    await tx.query(
      `delete from threads t where t.history_origin=$1
      and not exists(select 1 from messages where thread_id=t.id)
      and not exists(select 1 from recovery_entries where thread_id=t.id)
      and not exists(select 1 from commitments where thread_id=t.id)
      and not exists(select 1 from recovery_actions where thread_id=t.id)`,
      [job.id],
    );
  }
  await tx.query(
    `update recovery_imports set status=$2,cursor_data='{}',lease_key=null,updated_at=now() where id=$1`,
    [job.id, job.status === 'applied' ? 'undone' : 'cancelled'],
  );
}
