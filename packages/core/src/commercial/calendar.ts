import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { withTransaction } from '../db/pool.js';
import { eventKey } from './radar.js';

export function signedEvent(
  raw: string,
  signature: string,
  secret: string,
  vendor: string,
  now = Date.now(),
) {
  const fields = signature.split(',').map((x) => x.trim());
  const time = fields.find((x) => x.startsWith('t='))?.slice(2);
  const calendly = vendor === 'calendly';
  if (calendly && (!time || !/^\d+$/.test(time) || Math.abs(now - Number(time) * 1000) > 300000))
    return false;
  const expected = createHmac('sha256', secret)
    .update(calendly ? time + '.' + raw : raw)
    .digest();
  const signatures = calendly
    ? fields.filter((s) => s.startsWith('v1=')).map((s) => s.slice(3))
    : [signature];
  return signatures.some(
    (s) => /^[a-f0-9]{64}$/i.test(s) && timingSafeEqual(expected, Buffer.from(s, 'hex')),
  );
}
const instant = z.string().datetime({ offset: true });
const cal = z.object({
  triggerEvent: z.enum(['BOOKING_CREATED', 'BOOKING_CANCELLED', 'BOOKING_RESCHEDULED']),
  createdAt: instant,
  payload: z.object({
    uid: z.string().min(1),
    rescheduleUid: z.string().optional(),
    startTime: instant,
    attendees: z.array(z.object({ email: z.string().email() })).length(1),
  }),
});
const calendly = z.object({
  event: z.enum(['invitee.created', 'invitee.canceled']),
  created_at: instant,
  payload: z.object({
    uri: z.string().min(1),
    email: z.string().email(),
    scheduled_event: z.object({ start_time: instant }),
  }),
});
export function parseBooking(input: unknown, vendor: string) {
  if (vendor === 'cal') {
    const { payload: p, triggerEvent, createdAt } = cal.parse(input);
    return {
      id: p.uid,
      oldId: p.rescheduleUid,
      email: p.attendees[0].email,
      start: p.startTime,
      at: createdAt,
      cancelled: triggerEvent === 'BOOKING_CANCELLED',
    };
  }
  const { event, payload: p, created_at } = calendly.parse(input);
  return {
    id: p.uri,
    oldId: undefined,
    email: p.email,
    start: p.scheduled_event.start_time,
    at: created_at,
    cancelled: event === 'invitee.canceled',
  };
}

export async function recordBooking(
  client: string,
  vendor: string,
  key: string,
  event: ReturnType<typeof parseBooking>,
) {
  return withTransaction(async (tx) => {
    const {
      rows: [p],
    } = await tx.query(
      `select p.* from commercial_profiles p join clients c on c.id=p.client_id
    join organizations o on o.id=c.organization_id where p.client_id=$1 and calendar_key=$2 and calendar_vendor=$3
    and c.status='active' and coalesce(o.overroi_account_status,'active')<>'blocked' for update of p`,
      [client, key, vendor],
    );
    if (!p) return 'disabled';
    const org = p.organization_id;
    const booking = eventKey(vendor, event.id);
    const { rows } = await tx.query(
      `select t.id,t.owner_id from threads t where t.client_id=$1 and t.organization_id=$2 and lower(t.contact_email)=lower($3)
    and (exists(select 1 from commercial_bookings b where b.thread_id=t.id and b.booking_id=$4)
      or (t.status='open' and not exists(select 1 from commercial_bookings b where b.client_id=$1 and b.booking_id=$4)))
    and t.ai_category not in ('unsubscribe','bounce','not_interested') and not exists(select 1 from suppression_list
      where organization_id=$2 and (client_id is null or client_id=$1) and lower(email)=lower($3))
    limit 2 for update`,
      [client, org, event.email, booking],
    );
    if (rows.length !== 1) return 'unmatched';
    const t = rows[0];
    const saved = await tx.query(
      `insert into commercial_bookings(organization_id,client_id,thread_id,booking_id,starts_at,cancelled,updated_at)
    values($1,$2,$3,$4,$5,$6,$7) on conflict(client_id,booking_id) do update set starts_at=$5,cancelled=$6,updated_at=$7
    where commercial_bookings.updated_at<$7 and commercial_bookings.thread_id=$3`,
      [org, client, t.id, booking, event.start, event.cancelled, event.at],
    );
    if (!saved.rowCount) return 'duplicate';
    if (event.oldId && event.oldId !== event.id) {
      const previous = eventKey(vendor, event.oldId);
      await tx.query(
        'update commercial_bookings set cancelled=true,updated_at=$3 where thread_id=$1 and booking_id=$2 and updated_at<$3',
        [t.id, previous, event.at],
      );
      await tx.query(
        "update commitments set status='cancelled' where thread_id=$1 and source_key=$2 and status='open'",
        [t.id, previous],
      );
    }
    if (event.cancelled)
      await tx.query(
        "update commitments set status='cancelled',updated_at=now() where thread_id=$1 and source_key=$2 and status='open'",
        [t.id, booking],
      );
    else
      await tx.query(
        `insert into commitments (organization_id,client_id,thread_id,owner_id,action,due_at,timezone,source,source_key)
   values($1,$2,$3,$4,'Registrar resultado da reunião',$5,'America/Sao_Paulo','manual',$6)
   on conflict(organization_id,client_id,thread_id,source,source_key) do update set due_at=$5,status='open',updated_at=now() where commitments.status<>'done'`,
        [org, client, t.id, t.owner_id || p.owner_id, event.start, booking],
      );
    await tx.query(
      `insert into commercial_events(organization_id,client_id,thread_id,source,external_id,kind,evidence,occurred_at,offer,decision)
   values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'confirmed') on conflict do nothing`,
      [
        org,
        client,
        t.id,
        vendor,
        eventKey(booking, event.at),
        event.cancelled ? 'cancelled' : 'scheduled',
        event.start,
        event.at,
        p.offer,
      ],
    );
    return 'accepted';
  });
}
