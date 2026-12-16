import { z } from 'zod';
import { assertSafeWebhookUrl, query, SsrfBlockedError } from '@overb2b/core';
import { handleApiError, requireAdmin, requireSession } from '@/lib/auth';
import { insecureDefaults } from '@/lib/access';
import { getOrgSettings, maskSecret, updateOrgSettings } from '@/lib/org-settings';

const updateSettingsSchema = z.object({
  organizationName: z.string().min(2).optional(),
  warmupStrategy: z.enum(['native_pool', 'hybrid', 'external_only']).optional(),
  millionVerifierApiKey: z.string().optional(),
  reoonApiKey: z.string().optional(),
  zapmailApiKey: z.string().optional(),
  maildosoApiKey: z.string().optional(),
  instantlyApiKey: z.string().optional(),
  defaultWebhookUrl: z.string().optional(),
});

export async function GET() {
  try {
    const session = await requireSession();
    const [orgRes, settings] = await Promise.all([
      query<{ id: string; name: string; slug: string; plan: string; warmup_strategy: string }>(
        `select id, name, slug, plan, warmup_strategy from organizations where id = $1`,
        [session.organizationId],
      ),
      getOrgSettings(session.organizationId),
    ]);

    return Response.json({
      canManage: session.role !== 'member',
      // Only who can fix it needs to know.
      insecure: session.role === 'member' ? [] : insecureDefaults(),
      organization: orgRes.rows[0],
      integrations: {
        millionVerifierConfigured: Boolean(
          settings.millionVerifierApiKey || process.env.MILLIONVERIFIER_API_KEY,
        ),
        millionVerifierMasked: maskSecret(settings.millionVerifierApiKey),
        reoonConfigured: Boolean(settings.reoonApiKey || process.env.REOON_API_KEY),
        reoonMasked: maskSecret(settings.reoonApiKey),
        zapmailConfigured: Boolean(settings.zapmailApiKey || process.env.ZAPMAIL_API_KEY),
        zapmailMasked: maskSecret(settings.zapmailApiKey),
        maildosoConfigured: Boolean(settings.maildosoApiKey || process.env.MAILDOSO_API_KEY),
        maildosoMasked: maskSecret(settings.maildosoApiKey),
        instantlyConfigured: Boolean(settings.instantlyApiKey || process.env.INSTANTLY_API_KEY),
        instantlyMasked: maskSecret(settings.instantlyApiKey),
        defaultWebhookUrl: settings.defaultWebhookUrl || '',
      },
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

    await updateOrgSettings(session.organizationId, {
      millionVerifierApiKey: body.millionVerifierApiKey,
      reoonApiKey: body.reoonApiKey,
      zapmailApiKey: body.zapmailApiKey,
      maildosoApiKey: body.maildosoApiKey,
      instantlyApiKey: body.instantlyApiKey,
      defaultWebhookUrl: safeWebhookUrl,
    });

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
