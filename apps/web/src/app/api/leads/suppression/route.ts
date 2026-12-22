import { z } from 'zod';
import { blockAddress, query, withTransaction } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const addSuppressionSchema = z.object({
  email: z.string().email(),
  clientId: z.string().regex(/^[1-9]\d*$/).nullable().optional(),
  reason: z.enum(['unsubscribe', 'hard_bounce', 'complaint', 'manual']).default('manual'),
});

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const clientId = new URL(req.url).searchParams.get('clientId');
    const res = await query(
      `select s.*, c.name as client_name
       from suppression_list s
       left join clients c on c.id = s.client_id
       where s.organization_id = $1 and ($2::bigint is null or s.client_id is null or s.client_id=$2)
       order by s.created_at desc
       limit 200`,
      [session.organizationId, clientId],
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

    const result = await withTransaction(async (tx) => {
      const scope = body.clientId ?? null;
      if (scope && !(await tx.query('select 1 from clients where organization_id=$1 and id=$2',
        [session.organizationId, scope])).rowCount) return null;
      await blockAddress(tx, session.organizationId, scope, email, body.reason === 'hard_bounce', body.reason);
      return { email };
    });
    if (!result) return Response.json({ error: 'Cliente inválido.' }, { status: 404 });
    return Response.json({ item: result }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'E-mail inválido' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
