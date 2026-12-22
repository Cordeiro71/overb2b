import { z } from 'zod';
import { assertSafeWebhookUrl, query, SsrfBlockedError } from '@overb2b/core';
import { handleApiError, requireAdmin, requireSession } from '@/lib/auth';
import { getOrgSettings, updateOrgSettings } from '@/lib/org-settings';
import { isOperator } from '@/lib/platform';

const updateSettingsSchema = z.object({
  organizationName: z.string().trim().min(2, 'Informe o nome da organização.').max(140).optional(),
  warmupStrategy: z.enum(['native_pool', 'hybrid', 'external_only']).optional(),
  defaultWebhookUrl: z.string().max(2000).optional(),
});

export async function GET() {
  try {
    const session = await requireSession();
    const [orgRes, settings, operator] = await Promise.all([
      query<{ id: string; name: string; slug: string; warmup_strategy: string }>(
        `select id, name, slug, warmup_strategy from organizations where id = $1`,
        [session.organizationId],
      ),
      getOrgSettings(session.organizationId),
      isOperator(session),
    ]);

    return Response.json({
      canManage: session.role !== 'member',
      operator,
      organization: orgRes.rows[0],
      // Whoever has the address can post to it.
      defaultWebhookUrl: session.role === 'member' ? '' : settings.defaultWebhookUrl || '',
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireAdmin();
    const body = updateSettingsSchema.parse(await req.json());

    let safeWebhookUrl: string | undefined = undefined;
    if (body.defaultWebhookUrl !== undefined) {
      const trimmed = body.defaultWebhookUrl.trim();
      safeWebhookUrl = trimmed ? await assertSafeWebhookUrl(trimmed) : '';
    }

    if (body.organizationName || body.warmupStrategy) {
      await query(
        `update organizations
         set name = coalesce($2, name),
             warmup_strategy = coalesce($3, warmup_strategy),
             updated_at = now()
         where id = $1`,
        [session.organizationId, body.organizationName?.trim() ?? null, body.warmupStrategy ?? null],
      );
    }

    await updateOrgSettings(session.organizationId, { defaultWebhookUrl: safeWebhookUrl });

    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      return Response.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof z.ZodError) {
      return Response.json(
        { error: err.errors[0]?.message || 'Configurações inválidas' },
        { status: 400 },
      );
    }
    return handleApiError(err);
  }
}
