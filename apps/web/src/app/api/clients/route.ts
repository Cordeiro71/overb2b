import { navigationOptions } from '@/lib/client-options';
import { z } from 'zod';
import { assertSafeWebhookUrl, query, SsrfBlockedError } from '@overb2b/core';
import { handleApiError, requireAdmin, requireSession } from '@/lib/auth';

const createClientSchema = z.object({
  name: z.string().min(2, 'Informe o nome do cliente'),
  companyDomain: z.string().optional().nullable(),
  industry: z.string().optional().nullable(),
  icpProfile: z.enum(['google', 'microsoft', 'brazil_smb', 'mixed']).default('mixed'),
  alertWebhookUrl: z.string().url().optional().or(z.literal('')).nullable(),
  notes: z.string().optional().nullable(),
});

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    if (new URL(req.url).searchParams.get('view') === 'options') {
      const { clients } = await navigationOptions(session.organizationId);
      return Response.json({ clients }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const res = await query(
      `select
         c.*,
         (select count(*)::int from mailboxes m where m.client_id = c.id and m.archived_at is null) as mailbox_count,
         (select count(*)::int from leads l where l.client_id = c.id) as lead_count,
         (select count(*)::int from campaigns cp where cp.client_id = c.id and cp.status = 'active') as active_campaigns,
         (select count(*)::int from threads t where t.client_id = c.id and t.ai_category in ('interested', 'info_requested')) as hot_leads
       from clients c
       where c.organization_id = $1
       order by c.created_at desc`,
      [session.organizationId],
    );
    return Response.json({ clients: res.rows });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireAdmin();
    const body = createClientSchema.parse(await req.json());

    const rawWebhook = body.alertWebhookUrl?.trim() || '';
    const safeWebhookUrl = rawWebhook ? await assertSafeWebhookUrl(rawWebhook) : null;

    const res = await query(
      `insert into clients (organization_id, name, company_domain, industry, icp_profile, alert_webhook_url, notes)
       values ($1, $2, $3, $4, $5, $6, $7)
       returning *`,
      [
        session.organizationId,
        body.name.trim(),
        body.companyDomain?.trim() || null,
        body.industry?.trim() || null,
        body.icpProfile,
        safeWebhookUrl,
        body.notes?.trim() || null,
      ],
    );

    return Response.json({ client: res.rows[0] }, { status: 201 });
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      return Response.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Dados inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
