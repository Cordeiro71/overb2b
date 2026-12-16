import { z } from 'zod';
import { assertSafeWebhookUrl, query, SsrfBlockedError, withTransaction } from '@overb2b/core';
import { handleApiError, requireAdmin } from '@/lib/auth';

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
    const session = await requireAdmin();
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
    const session = await requireAdmin();
    const { id } = await context.params;
    // Contacts, campaigns and conversations hang from the client. Only an empty one is really deleted.
    const outcome = await withTransaction(async (tx) => {
      const found = await tx.query(
        `select exists(select 1 from leads where client_id=c.id) or exists(select 1 from threads where client_id=c.id)
           or exists(select 1 from campaigns where client_id=c.id) or exists(select 1 from mailboxes where client_id=c.id) used
         from clients c where id=$1 and organization_id=$2 for update`,
        [id, session.organizationId],
      );
      if (!found.rowCount) return null;
      if (!found.rows[0].used) {
        await tx.query('delete from clients where id=$1', [id]);
        return { deleted: true };
      }
      await tx.query("update clients set status='archived',updated_at=now() where id=$1", [id]);
      await tx.query("update campaigns set status='paused',updated_at=now() where client_id=$1 and status='active'", [id]);
      await tx.query("update automations set status='paused',updated_at=now() where client_id=$1 and status='active'", [id]);
      return { archived: true };
    });
    return outcome
      ? Response.json(outcome)
      : Response.json({ error: 'Cliente não encontrado.' }, { status: 404 });
  } catch (err) {
    return handleApiError(err);
  }
}
