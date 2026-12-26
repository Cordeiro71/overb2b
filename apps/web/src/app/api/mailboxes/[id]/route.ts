import { z } from 'zod';
import { archiveMailbox, decryptJson, encryptJson, query, type MailboxCredentials } from '@overb2b/core';
import { handleApiError, HttpError, requireAdmin } from '@/lib/auth';
import { checkMailboxConnection, MANAGED, warmupMode } from '@/lib/mailboxes';

const port = z.coerce.number().int().min(1).max(65535);
const updateMailboxSchema = z.object({
  clientId: z.string().nullable().optional(),
  displayName: z.string().trim().min(1).max(120).optional(),
  dailyLimit: z.coerce.number().int().min(1).max(200).optional(),
  // The engine owns the other states.
  status: z.enum(['ready', 'disabled']).optional(),
  warmupEnabled: z.boolean().optional(),
  warmupMode: z.enum(['native', 'external', 'off']).optional(),
  warmupDailyTarget: z.coerce.number().int().min(0).max(60).optional(),
  isSeedPool: z.boolean().optional(),
  credentials: z
    .object({
      smtpHost: z.string().trim().min(2),
      smtpPort: port,
      smtpSecure: z.boolean(),
      imapHost: z.string().trim().min(2),
      imapPort: port,
      imapSecure: z.boolean(),
      username: z.string().trim().min(1),
      // Empty keeps the stored password.
      password: z.string().max(400),
    })
    .partial()
    .optional(),
});
type Context = { params: Promise<{ id: string }> };
const missing = () => Response.json({ error: 'Caixa não encontrada.' }, { status: 404 });

export async function GET(_req: Request, context: Context) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;
    const { rows } = await query<{ credentials_enc: string; managed: boolean }>(
      'select credentials_enc,managed from mailboxes where id=$1 and organization_id=$2 and archived_at is null',
      [id, session.organizationId],
    );
    if (!rows[0]) return missing();
    if (rows[0].managed) return Response.json({ connection: null });
    const { password, ...connection } = decryptJson<MailboxCredentials>(rows[0].credentials_enc);
    return Response.json(
      { connection, hasPassword: Boolean(password) },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request, context: Context) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;
    const body = updateMailboxSchema.parse(await req.json().catch(() => null));
    const found = await query<{ email: string; credentials_enc: string; status: string; managed: boolean }>(
      'select email,credentials_enc,status,managed from mailboxes where id=$1 and organization_id=$2 and archived_at is null',
      [id, session.organizationId],
    );
    if (!found.rows[0]) return missing();
    if (found.rows[0].managed) {
      // The organization names it, links it to a client and pauses it. The rest belongs to who delivered it.
      const { clientId: _c, displayName: _d, status, ...reserved } = body;
      const held = !['ready', 'active', 'disabled'].includes(found.rows[0].status);
      if (Object.values(reserved).some((v) => v !== undefined) || (status === 'ready' && held))
        throw new HttpError(MANAGED, 403);
    }
    if (
      body.clientId &&
      !(
        await query('select 1 from clients where id=$1 and organization_id=$2', [
          body.clientId,
          session.organizationId,
        ])
      ).rowCount
    )
      return Response.json({ error: 'Cliente inválido.' }, { status: 404 });

    let credentials: string | null = null;
    let connection = null;
    if (body.credentials) {
      const current = decryptJson<MailboxCredentials>(found.rows[0].credentials_enc);
      const { password, ...fields } = body.credentials;
      const next = { ...current, ...fields, password: password || current.password };
      // A senha salva pertence aos servidores e ao usuário já aprovados.
      if (!password && (Object.keys(fields) as (keyof typeof fields)[]).some(k => fields[k] !== current[k]))
        throw new HttpError('Informe a senha de novo ao alterar os servidores ou o usuário.', 400);
      connection = await checkMailboxConnection(session.organizationId, found.rows[0].email, next);
      if (!connection.ok) throw new HttpError(connection.error, 422);
      credentials = encryptJson(next);
    }

    const res = await query(
      `update mailboxes m
       set client_id = case when $3::boolean then $4::bigint else client_id end,
           display_name = coalesce($5, display_name),
           daily_limit = coalesce($6, daily_limit),
           status = case
             when $7::text is not null then $7
             -- A corrected password returns the mailbox to where it was in the warmup.
             when status='error' and $12::boolean then
               case when sent_total>0 or warmup_started_at<=now()-interval '14 days' then 'ready' else 'warming' end
             else status end,
           -- A reactivation is judged by what happens from now on.
           bounce_base_sent = case when status='paused_bounce' and $7='ready' then sent_total else bounce_base_sent end,
           bounce_base_bounced = case when status='paused_bounce' and $7='ready' then bounced_total else bounce_base_bounced end,
           bounce_rate = case when status='paused_bounce' and $7='ready' then 0 else bounce_rate end,
           warmup_enabled = coalesce($8, warmup_enabled),
           warmup_mode = coalesce($9, warmup_mode),
           warmup_daily_target = coalesce($10, warmup_daily_target),
           is_seed_pool = coalesce($11, is_seed_pool),
           credentials_enc = coalesce($13, credentials_enc),
           last_error = case when $12::boolean or $7='ready' then null else last_error end,
           updated_at = now()
       where id = $1 and organization_id = $2 and archived_at is null
         and ($13::text is null or (not managed and credentials_enc = $14))
       returning id, email, status, daily_limit, warmup_enabled, warmup_mode, warmup_daily_target, is_seed_pool`,
      [
        id,
        session.organizationId,
        body.clientId !== undefined,
        body.clientId || null,
        body.displayName ?? null,
        body.dailyLimit ?? null,
        body.status ?? null,
        body.warmupEnabled ?? null,
        body.warmupMode ? await warmupMode(body.warmupMode) : null,
        body.warmupDailyTarget ?? null,
        body.isSeedPool ?? null,
        Boolean(connection?.ok),
        credentials,
        found.rows[0].credentials_enc,
      ],
    );
    if (!res.rows[0]) throw new HttpError('O acesso mudou. Reabra a caixa e confira os dados.', 409);
    return Response.json({ mailbox: res.rows[0], connection });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Dados inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}

export async function DELETE(_req: Request, context: Context) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;
    const managed = await query(
      // One bought in the app can be cancelled in the app.
      'select 1 from mailboxes where id=$1 and organization_id=$2 and managed and supplier_uid is null and archived_at is null',
      [id, session.organizationId],
    );
    if (managed.rowCount) throw new HttpError(MANAGED, 403);
    const done = await archiveMailbox(session.organizationId, id);
    return done ? Response.json({ archived: true }) : missing();
  } catch (err) {
    return handleApiError(err);
  }
}
