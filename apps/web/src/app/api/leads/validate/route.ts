import { enrollImports } from '@/lib/enroll-imports';
import { z } from 'zod';
import { lookupMxProvider, platformKeys, query, verifyEmailAddress, withTransaction } from '@overb2b/core';
import { handleApiError, requireAdmin } from '@/lib/auth';
import { getOrgSettings } from '@/lib/org-settings';
import { reserveValidations, returnValidations } from '@/lib/plan';

const validateSchema = z.object({
  clientId: z
    .string()
    .regex(/^[1-9]\d{0,17}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export async function POST(req: Request) {
  try {
    const session = await requireAdmin();
    const body = validateSchema.parse(await req.json().catch(() => ({})));
    const own = await getOrgSettings(session.organizationId);
    const ownKey = Boolean(own.millionVerifierApiKey || own.reoonApiKey);
    const keys = ownKey ? own : await platformKeys();

    return await withTransaction(async (lock) => {
      // Two people, or two clicks, would pay twice for the same addresses.
      const { rows } = await lock.query<{ free: boolean }>(
        "select pg_try_advisory_xact_lock(hashtext('overb2b:validate'),hashtext($1)) free",
        [session.organizationId],
      );
      if (!rows[0].free)
        return Response.json({ error: 'Já há uma validação em andamento. Aguarde.' }, { status: 409 });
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
           and validation_status = 'pending' and status = 'active'
           ${clientClause}
         order by validated_at asc nulls first, id
         limit $2`,
        params,
      );

      if (!res.rows.length)
        return Response.json({ validated: 0, validCount: 0, invalidCount: 0, verified: 0 });
      if (!keys.millionVerifierApiKey && !keys.reoonApiKey)
        return Response.json(
          { error: 'A validação está indisponível no momento. Fale com o suporte.' },
          { status: 409 },
        );
      // An organization with its own key pays for its own checks.
      const metered = !ownKey;
      if (metered) res.rows.length = await reserveValidations(session.organizationId, res.rows.length);

      let validated = 0;
      let verified = 0;
      const validIds: string[] = [];
      let invalidCount = 0;

      const pending = [...res.rows];
      const work = async () => {
        for (let lead = pending.shift(); lead; lead = pending.shift()) {
          const [verif, mx] = await Promise.all([
            verifyEmailAddress(lead.email, {
              millionVerifierApiKey: keys.millionVerifierApiKey,
              reoonApiKey: keys.reoonApiKey,
            }),
            lookupMxProvider(lead.email),
          ]);
          await query(
            `update leads
             set validation_status = $2,
                 validation_provider = $3,
                 validated_at = now(),
    XX
                 updated_at = now()
             where id = $1`,
            [lead.id, verif.status, verif.provider, mx.mxHost, mx.provider, mx.failed],
          );
          validated += 1;
          if (verif.provider !== 'native_dns') verified += 1;
          if (verif.status === 'valid') validIds.push(lead.id);
          if (verif.status === 'invalid') invalidCount += 1;
        }
      };
      try {
        // Each answer takes seconds. Six at a time keep 50 addresses within one request.
        const lanes = await Promise.allSettled(Array.from({ length: 6 }, work));
        // Count only after every check ended, otherwise the ones still running would be given back.
        const broken = lanes.find((lane) => lane.status === 'rejected');
        if (broken && !validated) throw broken.reason;
      } finally {
        if (metered) await returnValidations(session.organizationId, res.rows.length - verified);
      }
      await enrollImports(session.organizationId, validIds);
      return Response.json({
        validated,
        validCount: validIds.length,
        invalidCount,
        verified,
      });
    });
  } catch (err) {
    return handleApiError(err);
  }
}
