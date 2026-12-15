import { enrollImports } from '@/lib/enroll-imports';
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
  preview: z.boolean().default(false),
  runMxDetection: z.boolean().default(true),
});

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = importSchema.parse(await req.json());

    // Confirm client belongs to organization
    const clientRes = await query(`select id from clients where id = $1 and organization_id = $2`, [
      body.clientId,
      session.organizationId,
    ]);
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

    // A malformed identifier must not bypass the Radar by creating an unlinked contact.
    const withId = parsed.valid.filter((r) => r.customVars.cnpj);
    if (withId.length) {
      const invalid = await query(
        `select 1 from unnest($3::text[],$4::text[]) v(email,cnpj)
 left join leads l on l.organization_id=$1 and l.client_id=$2 and lower(l.email)=v.email
 left join companies c on c.id=l.company_id
 where cnpj_root_if_valid(v.cnpj) is null or c.cnpj_root<>cnpj_root_if_valid(v.cnpj) limit 1`,
        [
          session.organizationId,
          body.clientId,
          withId.map((r) => r.email),
          withId.map((r) => r.customVars.cnpj),
        ],
      );
      if (invalid.rowCount)
        return Response.json(
          {
            error:
              'Há CNPJ inválido ou diferente do vínculo atual. Corrija a planilha antes de importar.',
          },
          { status: 409 },
        );
    }
    // Load suppression emails for this org/client
    const suppRes = await query<{ email: string }>(
      `select lower(email) as email from suppression_list
       where organization_id = $1 and (client_id is null or client_id = $2)`,
      [session.organizationId, body.clientId],
    );
    const suppressedSet = new Set(suppRes.rows.map((r) => r.email));

    if (body.preview) {
      const existing = await query<{ email: string }>(
        'select lower(email) email from leads where organization_id=$1 and client_id=$2 and lower(email)=any($3::text[])',
        [session.organizationId, body.clientId, parsed.valid.map((r) => r.email)],
      );
      const ready = parsed.valid.filter((r) => !suppressedSet.has(r.email));
      const known = new Set(existing.rows.map((r) => r.email));
      return Response.json({
        count: ready.length,
        known: ready.filter((r) => known.has(r.email)).length,
        skipped: parsed.skipped,
        suppressed: parsed.valid.length - ready.length,
      });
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

    const importedIds: string[] = [];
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
      const validationStatus = mx ? (mx.mxHost ? 'pending' : 'invalid') : 'pending';
      mxCounts[mxProvider] = (mxCounts[mxProvider] || 0) + 1;

      const saved = await query<{ id: string }>(
        `insert into leads (
           organization_id, client_id, email, first_name, last_name, company, role_title, website, phone,
           custom_vars, mx_host, mx_provider, validation_status, validation_provider, validated_at, imported_at
         ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14, $15, now())
         on conflict (organization_id, client_id, lower(email))
         do update set
           imported_at = now(),
           custom_vars = case when leads.company_id is null and excluded.custom_vars ? 'cnpj'
                              then leads.custom_vars || jsonb_build_object('cnpj', excluded.custom_vars->>'cnpj')
                              else leads.custom_vars end,
           first_name = coalesce(excluded.first_name, leads.first_name),
           last_name = coalesce(excluded.last_name, leads.last_name),
           company = coalesce(excluded.company, leads.company),
           role_title = coalesce(excluded.role_title, leads.role_title),
           mx_host = coalesce(excluded.mx_host, leads.mx_host),
           mx_provider = case when excluded.mx_provider <> 'unknown' then excluded.mx_provider else leads.mx_provider end,
           updated_at = now() returning id`,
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
      importedIds.push(saved.rows[0].id);
    }

    await enrollImports(session.organizationId, importedIds);

    return Response.json({
      imported: importedIds.length,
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
