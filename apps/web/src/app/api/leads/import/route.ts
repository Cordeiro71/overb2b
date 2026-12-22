import { enrollImports } from '@/lib/enroll-imports';
import { z } from 'zod';
import {
  extractDomainFromEmail,
  lookupMxProvider,
  parseLeadsCsv,
  query,
  withTransaction,
  type MxLookupResult,
} from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const importSchema = z.object({
  clientId: z.string().min(1, 'Selecione um cliente'),
  csvText: z
    .string()
    .min(5, 'Cole ou envie um CSV válido')
    .max(15_000_000, 'Arquivo grande demais. Divida a lista em partes menores.'),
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
      const uniqueDomains = Array.from(new Set(parsed.valid.map((r) => extractDomainFromEmail(r.email))));
      // A fixed number of workers and a deadline. Domains left out stay pending and are read at validation.
      const deadline = Date.now() + 20_000;
      await Promise.all(
        Array.from({ length: 40 }, async () => {
          for (let d = uniqueDomains.pop(); d && Date.now() < deadline; d = uniqueDomains.pop()) {
            const r = await lookupMxProvider(d);
            // Without an answer from the DNS, the contact stays pending. It is not invalid.
            if (!r.failed) mxCache.set(r.domain, r);
          }
        }),
      );
    }

    const rows: object[] = [];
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

      rows.push({
        email: row.email,
        first_name: row.firstName,
        last_name: row.lastName,
        company: row.company,
        role_title: row.roleTitle,
        website: row.website,
        phone: row.phone,
        custom_vars: row.customVars,
        mx_host: mx?.mxHost ?? null,
        mx_provider: mxProvider,
        validation_status: validationStatus,
        checked: Boolean(mx),
      });
    }

    // One statement per thousand rows. One per contact took seconds and left half imports behind.
    const importedIds = await withTransaction(async (tx) => {
      const ids: string[] = [];
      for (let i = 0; i < rows.length; i += 1000) {
        const saved = await tx.query<{ id: string }>(
          `insert into leads (
           organization_id, client_id, email, first_name, last_name, company, role_title, website, phone,
           custom_vars, mx_host, mx_provider, validation_status, validation_provider, validated_at, imported_at
         ) select $1, $2, r.email, r.first_name, r.last_name, r.company, r.role_title, r.website, r.phone,
             r.custom_vars, r.mx_host, r.mx_provider, r.validation_status,
             case when r.checked then 'native_dns' end, case when r.checked then now() end, now()
         from jsonb_to_recordset($3::jsonb) as r(email text, first_name text, last_name text, company text, role_title text,
           website text, phone text, custom_vars jsonb, mx_host text, mx_provider text, validation_status text, checked boolean)
         on conflict (organization_id, client_id, lower(email))
         do update set
           imported_at = now(),
           custom_vars = leads.custom_vars || case when leads.company_id is null then coalesce(excluded.custom_vars, '{}')
                                                   else coalesce(excluded.custom_vars, '{}') - 'cnpj' end,
           website = coalesce(excluded.website, leads.website),
           phone = coalesce(excluded.phone, leads.phone),
           -- The domain answers now. An old failure of the DNS does not condemn the address.
           validation_status = case when leads.validation_status = 'invalid' and leads.validation_provider = 'native_dns'
                                     and excluded.mx_host is not null then 'pending' else leads.validation_status end,
           first_name = coalesce(excluded.first_name, leads.first_name),
           last_name = coalesce(excluded.last_name, leads.last_name),
           company = coalesce(excluded.company, leads.company),
           role_title = coalesce(excluded.role_title, leads.role_title),
           mx_host = coalesce(excluded.mx_host, leads.mx_host),
           mx_provider = case when excluded.mx_provider <> 'unknown' then excluded.mx_provider else leads.mx_provider end,
           updated_at = now() returning id`,
          [session.organizationId, body.clientId, JSON.stringify(rows.slice(i, i + 1000))],
        );
        ids.push(...saved.rows.map((r) => r.id));
      }
      return ids;
    });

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
