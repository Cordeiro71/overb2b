import { z } from 'zod';
import { extractDomainFromEmail, lookupMxProvider, query } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const createLeadSchema = z.object({
  clientId: z.string().min(1),
  email: z.string().email(),
  createOnly: z.boolean().optional(),
  firstName: z.string().max(120).optional().nullable(),
  lastName: z.string().max(120).optional().nullable(),
  companyId: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
  cnpj: z.string().max(20).optional(),
  company: z.string().max(200).optional().nullable(),
  roleTitle: z.string().max(200).optional().nullable(),
  website: z.string().max(300).optional().nullable(),
  phone: z.string().max(40).optional().nullable(),
});

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(req.url);
    const clientId = searchParams.get('clientId');
    const mxProvider = searchParams.get('mxProvider');
    const validationStatus = searchParams.get('validationStatus');
    const search = searchParams.get('q')?.trim().slice(0, 80);
    const page = Math.min(5000, Math.max(1, Number(searchParams.get('page')) || 1));
    const size = 100;

    const params: unknown[] = [session.organizationId];
    const clauses: string[] = ['l.organization_id = $1'];

    if (clientId) {
      params.push(clientId);
      clauses.push(`l.client_id = $${params.length}`);
    }
    // The same rule of the counter: everything that is neither Google nor Microsoft.
    if (mxProvider === 'other') clauses.push("coalesce(l.mx_provider,'') not in ('google','microsoft')");
    else if (mxProvider) {
      params.push(mxProvider);
      clauses.push(`l.mx_provider = $${params.length}`);
    }
    if (validationStatus) {
      params.push(validationStatus);
      clauses.push(`l.validation_status = $${params.length}`);
    }
    if (search) {
      params.push(`%${search.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`);
      clauses.push(
        `(lower(l.email) like $${params.length} or lower(concat_ws(' ', l.first_name, l.last_name)) like $${params.length} or lower(coalesce(l.company, '')) like $${params.length})`,
      );
    }

    const listing = query(
      `select l.id,l.client_id,l.email,l.first_name,l.last_name,l.company,l.role_title,l.mx_host,l.mx_provider,
              l.validation_status,l.status, c.name as client_name, co.cnpj_root, co.outreach_paused_at
       from leads l
       join clients c on c.id = l.client_id and c.organization_id = l.organization_id
       left join companies co on co.id=l.company_id
       where ${clauses.join(' and ')}
       order by l.created_at desc, l.id desc
       limit ${size + 1} offset ${(page - 1) * size}`,
      params,
    );

    const summary = query(
      `select
         count(*)::int as total,
         count(*) filter (where mx_provider = 'google')::int as google_count,
         count(*) filter (where mx_provider = 'microsoft')::int as microsoft_count,
         count(*) filter (where coalesce(mx_provider,'') not in ('google', 'microsoft'))::int as other_count,
         count(*) filter (where validation_status = 'valid')::int as valid_count,
         count(*) filter (where validation_status = 'pending')::int as pending_count,
         count(*) filter (where validation_status = 'invalid')::int as invalid_count
       from leads
       where organization_id = $1 ${clientId ? 'and client_id = $2' : ''}`,
      clientId ? [session.organizationId, clientId] : [session.organizationId],
    );

    const [res, summaryRes] = await Promise.all([listing, summary]);
    return Response.json({
      leads: res.rows.slice(0, size),
      more: res.rows.length > size,
      summary: summaryRes.rows[0],
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = createLeadSchema.parse(await req.json());
    const client = await query('select 1 from clients where organization_id=$1 and id=$2', [
      session.organizationId,
      body.clientId,
    ]);
    if (!client.rowCount) return Response.json({ error: 'Cliente inválido.' }, { status: 404 });
    const email = body.email.trim().toLowerCase();
    const org = session.organizationId;
    const blocked = await query(
      'select 1 from suppression_list where organization_id=$1 and (client_id=$2 or client_id is null) and lower(email)=$3',
      [org, body.clientId, email],
    );
    if (blocked.rowCount)
      return Response.json({ error: 'Endereço bloqueado para este cliente.' }, { status: 409 });
    let name = body.company?.trim() || null;
    if (body.companyId) {
      const company = await query<{ name: string }>(
        'select name from companies where organization_id=$1 and client_id=$2 and id=$3',
        [org, body.clientId, body.companyId],
      );
      if (!company.rowCount || body.cnpj)
        return Response.json({ error: 'Confira a empresa e o cliente.' }, { status: 400 });
      name = company.rows[0].name;
    }
    if (
      body.cnpj &&
      !(await query('select 1 where cnpj_root_if_valid($1) is not null', [body.cnpj])).rowCount
    )
      return Response.json({ error: 'Informe o CNPJ completo com dígitos válidos.' }, { status: 400 });
    const answer =
      process.env.DRY_RUN_MODE === 'true' ? null : await lookupMxProvider(extractDomainFromEmail(email));
    // Without an answer from the DNS, the contact stays pending. It is not invalid.
    const mx = answer?.failed ? null : answer;
    const res = await query(
      `insert into leads (
         organization_id, client_id, email, first_name, last_name, company, role_title, website, phone,
         mx_host, mx_provider, validation_status, validation_provider, validated_at, company_id, custom_vars
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, case when $13::text is null then null else now() end, $14, $15::jsonb)
       on conflict (organization_id, client_id, lower(email))
       do update set first_name=coalesce(excluded.first_name,leads.first_name),last_name=coalesce(excluded.last_name,leads.last_name),
       company=coalesce(excluded.company,leads.company),role_title=coalesce(excluded.role_title,leads.role_title),
       website=coalesce(excluded.website,leads.website),phone=coalesce(excluded.phone,leads.phone),mx_host=coalesce(excluded.mx_host,leads.mx_host),
       mx_provider=case when excluded.mx_host is null then leads.mx_provider else excluded.mx_provider end,updated_at=now()
       where not $16::boolean
       returning *`,
      [
        session.organizationId,
        body.clientId,
        email,
        body.firstName?.trim() || null,
        body.lastName?.trim() || null,
        name,
        body.roleTitle?.trim() || null,
        body.website?.trim() || null,
        body.phone?.trim() || null,
        mx?.mxHost || null,
        mx?.provider || 'unknown',
        mx && !mx.mxHost ? 'invalid' : 'pending',
        mx ? 'native_dns' : null,
        body.companyId || null,
        JSON.stringify({ cnpj: body.cnpj || undefined }),
        Boolean(body.companyId || body.cnpj || body.createOnly),
      ],
    );

    if (!res.rowCount)
      return Response.json(
        { error: 'Este endereço já está cadastrado no cliente. Confira o vínculo em Contatos.' },
        { status: 409 },
      );
    return Response.json({ lead: res.rows[0] }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Lead inválido' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
