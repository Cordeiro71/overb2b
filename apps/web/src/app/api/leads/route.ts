import { z } from 'zod';
import { extractDomainFromEmail, lookupMxProvider, query } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const createLeadSchema = z.object({
  clientId: z.string().min(1),
  email: z.string().email(),
  firstName: z.string().optional().nullable(),
  lastName: z.string().optional().nullable(),
  company: z.string().optional().nullable(),
  roleTitle: z.string().optional().nullable(),
  website: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
});

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(req.url);
    const clientId = searchParams.get('clientId');
    const mxProvider = searchParams.get('mxProvider');
    const validationStatus = searchParams.get('validationStatus');
    const search = searchParams.get('q')?.trim();

    const params: unknown[] = [session.organizationId];
    const clauses: string[] = ['l.organization_id = $1'];

    if (clientId) {
      params.push(clientId);
      clauses.push(`l.client_id = $${params.length}`);
    }
    if (mxProvider) {
      params.push(mxProvider);
      clauses.push(`l.mx_provider = $${params.length}`);
    }
    if (validationStatus) {
      params.push(validationStatus);
      clauses.push(`l.validation_status = $${params.length}`);
    }
    if (search) {
      params.push(`%${search.toLowerCase()}%`);
      clauses.push(
        `(lower(l.email) like $${params.length} or lower(coalesce(l.first_name, '')) like $${params.length} or lower(coalesce(l.company, '')) like $${params.length})`,
      );
    }

    const res = await query(
      `select l.*, c.name as client_name, co.cnpj_root, co.outreach_paused_at
       from leads l
       join clients c on c.id = l.client_id and c.organization_id = l.organization_id
       left join companies co on co.id=l.company_id
       where ${clauses.join(' and ')}
       order by l.created_at desc
       limit 250`,
      params,
    );

    const summaryRes = await query(
      `select
         count(*)::int as total,
         count(*) filter (where mx_provider = 'google')::int as google_count,
         count(*) filter (where mx_provider = 'microsoft')::int as microsoft_count,
         count(*) filter (where mx_provider not in ('google', 'microsoft'))::int as other_count,
         count(*) filter (where validation_status = 'valid')::int as valid_count,
         count(*) filter (where validation_status = 'pending')::int as pending_count,
         count(*) filter (where validation_status = 'invalid')::int as invalid_count
       from leads
       where organization_id = $1 ${clientId ? 'and client_id = $2' : ''}`,
      clientId ? [session.organizationId, clientId] : [session.organizationId],
    );

    return Response.json({
      leads: res.rows,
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
    const client = await query('select 1 from clients where organization_id=$1 and id=$2',
      [session.organizationId, body.clientId]);
    if (!client.rowCount) return Response.json({ error: 'Cliente inválido.' }, { status: 404 });
    const email = body.email.trim().toLowerCase();
    const domain = extractDomainFromEmail(email);
    const mx = await lookupMxProvider(domain);

    const res = await query(
      `insert into leads (
         organization_id, client_id, email, first_name, last_name, company, role_title, website, phone,
         mx_host, mx_provider, validation_status, validation_provider, validated_at
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'native_dns', now())
       on conflict (organization_id, client_id, lower(email))
       do update set
         first_name = coalesce(excluded.first_name, leads.first_name),
         last_name = coalesce(excluded.last_name, leads.last_name),
         company = coalesce(excluded.company, leads.company),
         mx_host = excluded.mx_host,
         mx_provider = excluded.mx_provider,
         updated_at = now()
       returning *`,
      [
        session.organizationId,
        body.clientId,
        email,
        body.firstName?.trim() || null,
        body.lastName?.trim() || null,
        body.company?.trim() || null,
        body.roleTitle?.trim() || null,
        body.website?.trim() || null,
        body.phone?.trim() || null,
        mx.mxHost,
        mx.provider,
        mx.mxHost ? 'pending' : 'invalid',
      ],
    );

    return Response.json({ lead: res.rows[0] }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Lead inválido' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
