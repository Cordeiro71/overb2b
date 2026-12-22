import type { PoolClient } from 'pg';
import { getPool } from '../db/pool.js';
import { inferReason, ownText, salesDay, type Reason } from './signals.js';

type Candidate = {
  id: string;
  client_id: string;
  client_name: string;
  contact_name: string | null;
  contact_email: string;
  company_id: string | null;
  company: string | null;
  owner_id: string | null;
  owner_name: string | null;
  subject: string;
  ai_category: string;
  message_id: string | null;
  direction: string | null;
  sent_at: Date | null;
  body_text: string | null;
  auto_reply: boolean;
  source: string | null;
  sent_covered: boolean;
  commitment_id: string | null;
  due_at: Date | null;
  action: string | null;
  suppressed_signal: boolean;
  outbound_id: string | null;
  last_outbound: Date | null;
  last_text: string | null;
  newer_reply: boolean;
  incomplete: boolean;
};

export async function todayQueue(
  org: string,
  client: string | null,
  db: Pick<PoolClient, 'query'> = getPool(),
  threadId: string | null = null,
  now = new Date(),
) {
  const { rows } = await db.query<Candidate>(
    `select t.id,t.client_id,c.name client_name,t.contact_name,t.contact_email,t.subject,
       l.company_id,coalesce(l.company,co.name) company,coalesce(k.owner_id,t.owner_id) owner_id,
       u.name owner_name,t.ai_category,m.id message_id,m.direction,m.sent_at,m.body_text,m.auto_reply,
       outbox.id outbound_id,outbox.sent_at last_outbound, outbox.body_text last_text,m.source,m.sent_covered,k.id commitment_id,k.due_at,k.action,
       exists(select 1 from commercial_events e where e.client_id=t.client_id and e.decision='confirmed'
         and (e.thread_id=t.id or e.company_id=l.company_id and e.kind in ('won','lost'))
         and e.kind in ('won','lost','qualified','proposal') and e.occurred_at>=m.sent_at)
       or exists(select 1 from recovery_actions a where a.thread_id=t.id
         and a.action in ('dismiss','resolved','meeting','reply','snooze')
         and (a.item_key='m:'||m.id or a.details->>'messageId'=m.id::text)) suppressed_signal,
       exists(select 1 from threads other join conversation_messages outmsg on outmsg.thread_id=other.id
         where other.client_id=t.client_id and other.organization_id=t.organization_id and other.id<>t.id
         and lower(other.contact_email)=lower(t.contact_email) and outmsg.direction='outbound'
         and outmsg.sent_at>=m.sent_at) newer_reply,
       exists(select 1 from recovery_imports i where i.mailbox_id=t.mailbox_id and i.client_id=t.client_id
         and i.status='applied' and i.source='imap' and not i.sent_covered
         and m.sent_at between i.since_at and i.until_at) incomplete
     from threads t
     join clients c on c.id=t.client_id and c.organization_id=t.organization_id and c.status='active'
     join mailboxes b on b.id=t.mailbox_id and b.organization_id=t.organization_id
       and (b.client_id=t.client_id or b.client_id is null)
     left join leads l on l.id=t.lead_id and l.organization_id=t.organization_id and l.client_id=t.client_id
     left join companies co on co.id=l.company_id
     left join lateral (
       select id,direction,sent_at,left(body_text,4000) body_text,source,sent_covered,auto_reply
       from conversation_messages where thread_id=t.id and direction='inbound' order by sent_at desc,id desc limit 1
     ) m on true
     left join lateral (
       select id,action,owner_id,due_at from commitments where thread_id=t.id and status='open'
         and (due_at <= $4 or m.sent_at is null or created_at >= m.sent_at)
     ) k on true
     left join users u on u.id=coalesce(k.owner_id,t.owner_id)
     left join lateral (
       select id,sent_at,left(body_text,250) body_text from conversation_messages where thread_id=t.id and direction='outbound'
       order by sent_at desc,id desc limit 1
     ) outbox on true
     where t.organization_id=$1 and ($2::bigint is null or t.client_id=$2)
       and ($3::bigint is null or t.id=$3)
       and (k.id is not null or (not c.recovery_paused and t.status='open' and m.direction='inbound'
          and m.sent_at between $4::timestamptz-interval '400 days' and $4
          and t.ai_category<>'not_interested'))
       and (t.lead_id is null or l.id is not null)
       and coalesce(l.status,'') not in ('bounced','unsubscribed')
       and t.ai_category not in ('unsubscribe','bounce')
       and not exists (select 1 from suppression_list s where s.organization_id=t.organization_id
         and (s.client_id=t.client_id or s.client_id is null) and lower(s.email)=lower(t.contact_email))`,
    [org, client, threadId, now],
  );
  const day = salesDay(now);
  const priority: Record<Reason, number> = {
    commitment: 0,
    return: 1,
    proposal: 2,
    interest: 3,
    absence: 4,
    check: 5,
  };
  const items = rows.flatMap((r) => {
    const manual = !!r.commitment_id;
    if (r.due_at && r.due_at > now) return [];
    const answered = !!(r.last_outbound && r.sent_at && r.last_outbound >= r.sent_at);
    if (!manual && (r.suppressed_signal || !r.sent_at)) return [];
    const signal = r.due_at
      ? { reason: 'commitment' as const, due: r.due_at }
      : inferReason(r.body_text || '', r.sent_at!, r.source ? '' : r.ai_category, r.auto_reply);
    if (!signal || salesDay(signal.due) > day) return [];
    // A promise made long ago is shown on its date. Other old messages are not brought back.
    if (!manual && Math.max(signal.due.getTime(), r.sent_at!.getTime()) < now.getTime() - 90 * 86400000) return [];
    if (!manual && answered && signal.reason !== 'return') return [];
    const review =
      !manual &&
      (answered ||
        r.newer_reply ||
        !r.sent_covered ||
        r.incomplete ||
        ['absence', 'check'].includes(signal.reason));
    const reason = signal.reason;
    return [
      {
        id: r.id,
        key: manual
          ? `c:${r.commitment_id}:${r.message_id || 0}:${r.outbound_id || 0}`
          : 'm:' + r.message_id,
        messageId: r.message_id,
        clientId: r.client_id,
        client: r.client_name,
        contact: r.contact_name || r.contact_email,
        company: r.company,
        group: r.client_id + ':' + (r.company_id ? 'co' + r.company_id : r.contact_email.toLowerCase()),
        email: r.contact_email,
        owner: r.owner_name,
        ownerId: r.owner_id,
        subject: r.subject,
        reason,
        due: signal.due.toISOString(),
        received: r.sent_at?.toISOString(),
        review,
        lastSent: r.last_outbound?.toISOString(),
        lastText: r.last_text ? ownText(r.last_text) : null,
        source: r.source || 'unibox',
        incomplete: !!r.incomplete || r.sent_covered === false,
        evidence:
          r.action ||
          ownText(r.body_text || '')
            .replace(/\s+/g, ' ')
            .slice(0, 320),
      },
    ];
  });
  // A request that just arrived comes first. After that, promises by date and requests from newest to oldest.
  const request = (i: { reason: Reason }) => i.reason === 'proposal' || i.reason === 'interest';
  const fresh = (i: { reason: Reason; due: string }) =>
    request(i) && now.getTime() - Date.parse(i.due) <= 48 * 3600000;
  return items.sort(
    (a, b) =>
      Number(a.review) - Number(b.review) ||
      Number(fresh(b)) - Number(fresh(a)) ||
      priority[a.reason] - priority[b.reason] ||
      (request(a) ? b.due.localeCompare(a.due) : a.due.localeCompare(b.due)) ||
      a.id.localeCompare(b.id),
  );
}
