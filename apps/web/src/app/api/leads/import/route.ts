import { z } from 'zod';
import {
  extractDomainFromEmail,
  lookupMxProvider,
  parseLeadsCsv,
  query,
  type MxLookupResult,
} from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const importSchema = z.object({
  clientId: z.string().min(1, 'Selecione um cliente'),
  csvText: z.string().min(5, 'Cole ou envie um CSV válido'),
  runMxDetection: z.boolean().default(true),
});

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = importSchema.parse(await req.json());

    // Confirm client belongs to organization
    const clientRes = await query(
      `select id from clients where id = $1 and organization_id = $2`,
      [body.clientId, session.organizationId],
    );
    if (clientRes.rows.length === 0) {
      return Response.json({ error: 'Cliente inválido.' }, { status: 404 });
    }

    const parsed = parseLeadsCsv(body.csvText);
    if (parsed.valid.length === 0) {
      return Response.json(
        { error: 'Nenhum e-mail válido encontrado no CSV. Inclua uma coluna "email".' },
        { status: 400 },
      );
    }

    // Deduplicate DNS MX lookups by unique domain for speed
    const mxCache = new Map<string, MxLookupResult>();
    if (body.runMxDetection) {
      const uniqueDomains = Array.from(
        new Set(parsed.valid.map((r) => extractDomainFromEmail(r.email))),
      ).slice(0, 200);

      // Process in batches of 15 concurrent DNS lookups
      for (let i = 0; i < uniqueDomains.length; i += 15) {
        const chunk = uniqueDomains.slice(i, i + 15);
        const results = await Promise.all(chunk.map((d) => lookupMxProvider(d)));
        results.forEach((r) => mxCache.set(r.domain, r));
      }
    }

    // Load suppression emails for this org/client
    const suppRes = await query<{ email: string }>(
      `select lower(email) as email from suppression_list
       where organization_id = $1 and (client_id is null or client_id = $2)`,
      [session.organizationId, body.clientId],
    );
    const suppressedSet = new Set(suppRes.rows.map((r) => r.email));

    let imported = 0;
    let suppressed = 0;
    const mxCounts: Record<string, number> = { google: 0, microsoft: 0, zoho: 0, other: 0, unknown: 0 };

    for (const row of parsed.valid) {
      if (suppressedSet.has(row.email)) {
        suppressed += 1;
        continue;
      }

      const domain = extractDomainFromEmail(row.email);
      const mx = mxCache.get(domain);
      const mxProvider = mx?.provider ?? 'unknown';
      const validationStatus = mx ? (mx.mxHost ? 'valid' : 'invalid') : 'pending';
      mxCounts[mxProvider] = (mxCounts[mxProvider] || 0) + 1;

      await query(
        `insert into leads (
           organization_id, client_id, email, first_name, last_name, company, role_title, website, phone,
           custom_vars, mx_host, mx_provider, validation_status, validation_provider, validated_at
         ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14, $15)
         on conflict (organization_id, client_id, lower(email))
         do update set
           first_name = coalesce(excluded.first_name, leads.first_name),
           last_name = coalesce(excluded.last_name, leads.last_name),
           company = coalesce(excluded.company, leads.company),
           role_title = coalesce(excluded.role_title, leads.role_title),
           mx_host = coalesce(excluded.mx_host, leads.mx_host),
           mx_provider = case when excluded.mx_provider <> 'unknown' then excluded.mx_provider else leads.mx_provider end,
           updated_at = now()`,
        [
          session.organizationId,
          body.clientId,
          row.email,
          row.firstName,
          row.lastName,
          row.company,
          row.roleTitle,
          row.website,
          row.phone,
          JSON.stringify(row.customVars),
          mx?.mxHost ?? null,
          mxProvider,
          validationStatus,
          mx ? 'native_dns' : null,
          mx ? new Date().toISOString() : null,
        ],
      );
      imported += 1;
    }

    // Auto-enroll newly imported valid leads into active 'lead_imported' visual automations for this client
    const activeAutos = await query<{ id: string }>(
      `select id from automations
       where organization_id = $1 and client_id = $2 and status = 'active' and trigger_kind = 'lead_imported'`,
      [session.organizationId, body.clientId],
    );
    for (const auto of activeAutos.rows) {
      const enrolledRes = await query(
        `insert into automation_runs (
           automation_id, organization_id, client_id, lead_id, status, current_node_id, next_run_at
         )
         select $1, $2, $3, l.id, 'active', 'trigger', now()
         from leads l
         where l.organization_id = $2
           and l.client_id = $3
           and l.status = 'active'
           and l.validation_status in ('valid', 'catch_all')
           and not exists (
             select 1 from automation_runs ar where ar.automation_id = $1 and ar.lead_id = l.id
           )
         returning id`,
        [auto.id, session.organizationId, body.clientId],
      );
      if ((enrolledRes.rowCount || 0) > 0) {
        await query(
          `update automations set entered_count = entered_count + $2, updated_at = now() where id = $1`,
          [auto.id, enrolledRes.rowCount],
        );
      }
    }

    return Response.json({
      imported,
      skipped: parsed.skipped,
      suppressed,
      mxBreakdown: mxCounts,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Payload inválido' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
