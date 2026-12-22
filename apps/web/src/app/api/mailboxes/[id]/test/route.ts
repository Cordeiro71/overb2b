import { decryptJson, query, type MailboxCredentials } from '@overb2b/core';
import { handleApiError, requireAdmin } from '@/lib/auth';
import { assertPublicMailHost } from '@/lib/mail-host';
import { testSmtpCredentials } from '@/lib/smtp-direct';

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;

    const res = await query<{ id: string; credentials_enc: string; managed: boolean }>(
      `select id, credentials_enc, managed from mailboxes where id = $1 and organization_id = $2 and archived_at is null`,
      [id, session.organizationId],
    );
    const mb = res.rows[0];
    if (!mb) {
      return Response.json({ error: 'Caixa não encontrada.' }, { status: 404 });
    }

    let creds: MailboxCredentials;
    try {
      creds = decryptJson<MailboxCredentials>(mb.credentials_enc);
    } catch {
      return Response.json({ ok: false, error: 'Não foi possível ler a senha salva. Digite-a de novo em Editar.' });
    }
    await assertPublicMailHost(creds.smtpHost);
    const result = await testSmtpCredentials(creds);

    await query(
      `update mailboxes set last_error = $2, updated_at = now(),
         send_retry_at = case when $2::text is null then null else send_retry_at end,
         status = case when status='error' and $2::text is null then
           case when sent_total>0 or warmup_started_at<=now()-interval '14 days' then 'ready' else 'warming' end
           else status end
       where id = $1`,
      [mb.id, result.ok ? null : `SMTP teste: ${(result.error || '').slice(0, 300)}`],
    );

    // The provider names itself in the refusal.
    if (mb.managed && !result.ok)
      return Response.json({ ok: false, error: 'Em manutenção pelo suporte.' });
    return Response.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
