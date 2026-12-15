import { z } from 'zod';
import {
  checkDomainDnsHealth,
  encryptJson,
  mapMxProviderToGroup,
  provisionMaildosoMailboxes,
  provisionZapmailMailboxes,
  query,
} from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';
import { getOrgSettings } from '@/lib/org-settings';

const provisionSchema = z.object({
  clientId: z.string().nullable().optional(),
  vendor: z.enum(['zapmail', 'maildoso']),
  domain: z.string().min(3),
  count: z.coerce.number().int().min(1).max(20).default(3),
  firstNamePrefix: z.string().min(1).default('Comercial'),
  lastNamePrefix: z.string().default(''),
  providerType: z.enum(['google', 'microsoft', 'smtp']).default('google'),
});

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = provisionSchema.parse(await req.json());
    if (body.clientId && !(await query(
      'select 1 from clients where id=$1 and organization_id=$2',
      [body.clientId, session.organizationId],
    )).rowCount) return Response.json({ error: 'Cliente inválido.' }, { status: 404 });
    const settings = await getOrgSettings(session.organizationId);

    const provisioned =
      body.vendor === 'zapmail'
        ? await provisionZapmailMailboxes(body, settings.zapmailApiKey)
        : await provisionMaildosoMailboxes(body, settings.maildosoApiKey);

    const dnsReport = await checkDomainDnsHealth(body.domain);
    const created: Array<{ id: string; email: string }> = [];

    for (const mb of provisioned.mailboxes) {
      const mxGroup =
        mb.provider === 'google'
          ? 'google'
          : mb.provider === 'microsoft'
            ? 'microsoft'
            : mapMxProviderToGroup(dnsReport.mx.provider);

      const ins = await query<{ id: string; email: string }>(
        `insert into mailboxes (
           organization_id, client_id, email, domain, display_name, provider, mx_group,
           credentials_enc, daily_limit, status, warmup_enabled, warmup_mode,
           dns_health, dns_score, dns_checked_at, external_provider_ref
         ) values ($1, $2, $3, $4, $5, $6, $7, $8, 25, 'warming', true, 'native', $9::jsonb, $10, now(), $11)
         on conflict (organization_id, lower(email)) do nothing
         returning id, email`,
        [
          session.organizationId,
          body.clientId || null,
          mb.email,
          body.domain.trim().toLowerCase(),
          mb.displayName,
          mb.provider,
          mxGroup,
          encryptJson(mb.credentials),
          JSON.stringify(dnsReport),
          dnsReport.score,
          mb.externalRef,
        ],
      );
      if (ins.rows[0]) created.push(ins.rows[0]);
    }

    return Response.json({ created, count: created.length }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Parâmetros inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
