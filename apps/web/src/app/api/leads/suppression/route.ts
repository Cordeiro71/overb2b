import { z } from 'zod';
import { extractDomainFromEmail, query } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const addSuppressionSchema = z.object({
  email: z.string().email(),
  clientId: z.string().nullable().optional(),
  reason: z.enum(['unsubscribe', 'hard_bounce', 'complaint', 'manual']).default('manual'),
});

export async function GET() {
  try {
    const session = await requireSession();
    const res = await query(
      `select s.*, c.name as client_name
       from suppression_list s
       left join clients c on c.id = s.client_id
       where s.organization_id = $1
       order by s.created_at desc
       limit 200`,
      [session.organizationId],
    );
    return Response.json({ items: res.rows });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = addSuppressionSchema.parse(await req.json());
    const email = body.email.trim().toLowerCase();
    const domain = extractDomainFromEmail(email);

    const res = await query(
      `insert into suppression_list (organization_id, client_id, email, domain, reason)
       values ($1, $2, $3, $4, $5)
       on conflict do nothing
       returning *`,
      [session.organizationId, body.clientId || null, email, domain, body.reason],
    );

    await query(
      `update leads set status = 'unsubscribed', updated_at = now()
       where organization_id = $1 and lower(email) = $2`,
      [session.organizationId, email],
    );

    return Response.json({ item: res.rows[0] || { email } }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'E-mail inválido' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
