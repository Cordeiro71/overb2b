import { z } from 'zod';
import { decryptJson, encryptJson, query, withTransaction, type MailboxCredentials } from '@overb2b/core';
import { handleApiError, requireAdmin } from '@/lib/auth';
import { assertPublicMailHost } from '@/lib/mail-host';
import { testSmtpCredentials } from '@/lib/smtp-direct';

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
    const { rows } = await query<{ credentials_enc: string }>(
      'select credentials_enc from mailboxes where id=$1 and organization_id=$2 and archived_at is null',
      [id, session.organizationId],
    );
    if (!rows[0]) return missing();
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
    const body = updateMailboxSchema.parse(await req.json());
    const found = await query<{ credentials_enc: string; status: string }>(
      'select credentials_enc,status from mailboxes where id=$1 and organization_id=$2 and archived_at is null',
      [id, session.organizationId],
    );
    if (!found.rows[0]) return missing();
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
    let connection: { ok: boolean; error?: string } | null = null;
    if (body.credentials) {
      const current = decryptJson<MailboxCredentials>(found.rows[0].credentials_enc);
      const { password, ...fields } = body.credentials;
      const next = { ...current, ...fields, password: password || current.password };
      await assertPublicMailHost(next.smtpHost, next.imapHost);
      connection = await testSmtpCredentials(next);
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
           last_error = case when $12::boolean or $7='ready' then null when $14::text is not null then $14 else last_error end,
           updated_at = now()
       where id = $1 and organization_id = $2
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
        body.warmupMode ?? null,
        body.warmupDailyTarget ?? null,
        body.isSeedPool ?? null,
        Boolean(connection?.ok),
        credentials,
        connection && !connection.ok ? 'SMTP: ' + (connection.error || '').slice(0, 300) : null,
      ],
    );
    return Response.json({ mailbox: res.rows[0], connection });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Dados inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}

/** Removing a mailbox erases its password and stops it. Conversations, results and opt-outs stay. */
export async function DELETE(_req: Request, context: Context) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;
    const done = await withTransaction(async (tx) => {
      const res = await tx.query(
        `update mailboxes set archived_at=now(),status='disabled',warmup_enabled=false,credentials_enc=$3,
           last_error=null,updated_at=now()
         where id=$1 and organization_id=$2 and archived_at is null returning id`,
        [id, session.organizationId, encryptJson({})],
      );
      if (!res.rowCount) return false;
      await tx.query('delete from campaign_mailboxes where mailbox_id=$1', [id]);
      await tx.query('delete from automation_mailboxes where mailbox_id=$1', [id]);
      // A follow-up must come from the address that started the conversation.
      await tx.query(
        `update campaign_leads set status='paused',last_error='A caixa desta sequência foi removida.',
           locked_at=null,locked_by=null,updated_at=now()
         where assigned_mailbox_id=$1 and status='in_progress'`,
        [id],
      );
      await tx.query(
        "update recovery_imports set status='cancelled',updated_at=now() where mailbox_id=$1 and status in ('queued','reading','preview','failed')",
        [id],
      );
      return true;
    });
    return done ? Response.json({ archived: true }) : missing();
  } catch (err) {
    return handleApiError(err);
  }
}
