import { z } from 'zod';
import { query } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

/** Messages that arrived and could not be tied to one conversation. Only sender and subject are kept. */
export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const client = new URL(req.url).searchParams.get('clientId') || null;
    const { rows } = await query(
      `select r.mailbox_id,r.source_key,r.from_email,r.subject,r.received_at,m.email mailbox
       from inbox_receipts r join mailboxes m on m.id=r.mailbox_id
       where m.organization_id=$1 and ($2::bigint is null or m.client_id=$2 or m.client_id is null)
         and r.outcome='review' and r.dismissed_at is null and r.received_at is not null
       order by r.received_at desc limit 100`,
      [session.organizationId, client],
    );
    return Response.json({ items: rows });
  } catch (err) {
    return handleApiError(err);
  }
}

const schema = z.object({
  mailbox: z.string().regex(/^[1-9]\d{0,17}$/),
  key: z.string().min(1).max(1200),
});
export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = schema.safeParse(await req.json().catch(() => null));
    if (!body.success) return Response.json({ error: 'Mensagem inválida.' }, { status: 400 });
    await query(
      `update inbox_receipts r set dismissed_at=now() from mailboxes m
       where m.id=r.mailbox_id and m.organization_id=$1 and r.mailbox_id=$2 and r.source_key=$3`,
      [session.organizationId, body.data.mailbox, body.data.key],
    );
    return Response.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
