import { decryptJson, parseBooking, query, recordBooking, signedEvent } from '@overb2b/core';
import { ensureDbReady } from '@/lib/auth';

export async function POST(req: Request, { params }: { params: Promise<{ client: string }> }) {
  const { client } = await params;
  if (!/^[1-9]\d{0,17}$/.test(client)) return new Response(null, { status: 404 });
  await ensureDbReady();
  const {
    rows: [p],
  } = await query(
    'select calendar_vendor,calendar_key from commercial_profiles where client_id=$1 and calendar_key is not null',
    [client],
  );
  if (!p) return new Response(null, { status: 404 });
  const raw = await req.text();
  if (raw.length > 256000) return new Response(null, { status: 413 });
  const vendor = p.calendar_vendor;
  const signature =
    req.headers.get(vendor === 'cal' ? 'x-cal-signature-256' : 'calendly-webhook-signature') || '';
  if (!signedEvent(raw, signature, decryptJson<string>(p.calendar_key), vendor))
    return new Response(null, { status: 401 });
  let event;
  try {
    event = parseBooking(JSON.parse(raw), vendor);
  } catch {
    return new Response(null, { status: 400 });
  }
  const status = await recordBooking(client, vendor, p.calendar_key, event);
  return Response.json({ status }, { status: 202 });
}
