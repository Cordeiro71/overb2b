import { z } from 'zod';
import { query } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

const updateMailboxSchema = z.object({
  clientId: z.string().nullable().optional(),
  displayName: z.string().min(1).optional(),
  dailyLimit: z.coerce.number().int().min(1).max(200).optional(),
  status: z.enum(['warming', 'ready', 'active', 'paused_bounce', 'error', 'disabled']).optional(),
  warmupEnabled: z.boolean().optional(),
  warmupMode: z.enum(['native', 'external', 'off']).optional(),
  warmupDailyTarget: z.coerce.number().int().min(0).max(60).optional(),
  isSeedPool: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = updateMailboxSchema.parse(await req.json());
    if (body.clientId && !(await query(
      'select 1 from clients where id=$1 and organization_id=$2',
      [body.clientId, session.organizationId],
    )).rowCount) return Response.json({ error: 'Cliente inválido.' }, { status: 404 });

    const res = await query(
      `update mailboxes
       set client_id = case when $3::boolean then $4::bigint else client_id end,
           display_name = coalesce($5, display_name),
           daily_limit = coalesce($6, daily_limit),
           status = coalesce($7, status),
           warmup_enabled = coalesce($8, warmup_enabled),
           warmup_mode = coalesce($9, warmup_mode),
           warmup_daily_target = coalesce($10, warmup_daily_target),
           is_seed_pool = coalesce($11, is_seed_pool),
           updated_at = now()
       where id = $1 and organization_id = $2
       returning id, email, status, daily_limit, warmup_enabled, warmup_mode, warmup_daily_target, is_seed_pool`,
      [
        id,
        session.organizationId,
        body.clientId !== undefined,
        body.clientId ?? null,
        body.displayName ?? null,
        body.dailyLimit ?? null,
        body.status ?? null,
        body.warmupEnabled ?? null,
        body.warmupMode ?? null,
        body.warmupDailyTarget ?? null,
        body.isSeedPool ?? null,
      ],
    );

    if (res.rows.length === 0) {
      return Response.json({ error: 'Caixa não encontrada.' }, { status: 404 });
    }
    return Response.json({ mailbox: res.rows[0] });
  } catch (err) {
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
      `delete from mailboxes where id = $1 and organization_id = $2 returning id`,
      [id, session.organizationId],
    );
    if (res.rows.length === 0) {
      return Response.json({ error: 'Caixa não encontrada.' }, { status: 404 });
    }
    return Response.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
