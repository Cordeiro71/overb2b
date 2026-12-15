import { z } from 'zod';
import { lookupMxProvider, query, verifyEmailAddress } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';
import { getOrgSettings } from '@/lib/org-settings';

const validateSchema = z.object({
  clientId: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = validateSchema.parse(await req.json().catch(() => ({})));
    const settings = await getOrgSettings(session.organizationId);

    const params: unknown[] = [session.organizationId, body.limit];
    let clientClause = '';
    if (body.clientId) {
      params.push(body.clientId);
      clientClause = `and client_id = $3`;
    }

    const res = await query<{ id: string; email: string }>(
      `select id, email
       from leads
       where organization_id = $1
         and (validation_status = 'pending' or mx_provider = 'unknown')
         ${clientClause}
       order by created_at desc
       limit $2`,
      params,
    );

    let validated = 0;
    let validCount = 0;
    let invalidCount = 0;

    for (const lead of res.rows) {
      const [verif, mx] = await Promise.all([
        verifyEmailAddress(lead.email, {
          millionVerifierApiKey: settings.millionVerifierApiKey,
          reoonApiKey: settings.reoonApiKey,
        }),
        lookupMxProvider(lead.email),
      ]);

      await query(
        `update leads
         set validation_status = $2,
             validation_provider = $3,
             validated_at = now(),
             mx_host = $4,
             mx_provider = $5,
             updated_at = now()
         where id = $1`,
        [lead.id, verif.status, verif.provider, mx.mxHost, mx.provider],
      );

      validated += 1;
      if (verif.status === 'valid' || verif.status === 'catch_all') validCount += 1;
      if (verif.status === 'invalid') invalidCount += 1;
    }

    return Response.json({
      validated,
      validCount,
      invalidCount,
      providerUsed: settings.millionVerifierApiKey
        ? 'millionverifier'
        : settings.reoonApiKey
          ? 'reoon'
          : 'native_dns',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
