import { z } from 'zod';
import { assertSafeWebhookUrl, query, SsrfBlockedError } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const updateClientSchema = z.object({
  name: z.string().min(2).optional(),
  companyDomain: z.string().nullable().optional(),
  industry: z.string().nullable().optional(),
  icpProfile: z.enum(['google', 'microsoft', 'brazil_smb', 'mixed']).optional(),
  alertWebhookUrl: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  status: z.enum(['active', 'paused', 'archived']).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = updateClientSchema.parse(await req.json());

    let safeWebhook: string | null = null;
    if (body.alertWebhookUrl !== undefined && body.alertWebhookUrl !== null) {
      const trimmed = body.alertWebhookUrl.trim();
      safeWebhook = trimmed ? await assertSafeWebhookUrl(trimmed) : '';
    }

    const res = await query(
      `update clients
       set name = coalesce($3, name),
           company_domain = coalesce($4, company_domain),
           industry = coalesce($5, industry),
           icp_profile = coalesce($6, icp_profile),
           alert_webhook_url = case when $7::text is null then alert_webhook_url else nullif($7, '') end,
           notes = coalesce($8, notes),
           status = coalesce($9, status),
           updated_at = now()
       where id = $1 and organization_id = $2
       returning *`,
      [
        id,
        session.organizationId,
        body.name ?? null,
        body.companyDomain === undefined ? null : body.companyDomain,
        body.industry === undefined ? null : body.industry,
        body.icpProfile ?? null,
        safeWebhook,
        body.notes === undefined ? null : body.notes,
        body.status ?? null,
      ],
    );

    if (res.rows.length === 0) {
      return Response.json({ error: 'Cliente não encontrado.' }, { status: 404 });
    }
    return Response.json({ client: res.rows[0] });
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

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const res = await query(
      `delete from clients where id = $1 and organization_id = $2 returning id`,
      [id, session.organizationId],
    );
    if (res.rows.length === 0) {
      return Response.json({ error: 'Cliente não encontrado.' }, { status: 404 });
    }
    return Response.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
