import { decryptJson, query, type MailboxCredentials } from '@overb2b/core';
import { handleApiError, requireAdmin } from '@/lib/auth';
import { checkMailboxConnection } from '@/lib/mailboxes';

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;

    const res = await query<{ id: string; email: string; credentials_enc: string; managed: boolean }>(
      `select id, email, credentials_enc, managed from mailboxes where id = $1 and organization_id = $2 and archived_at is null`,
      [id, session.organizationId],
    );
    const mb = res.rows[0];
    if (!mb) {
      return Response.json({ error: 'Caixa não encontrada.' }, { status: 404 });
    }

    const creds = decryptJson<MailboxCredentials>(mb.credentials_enc);
    const result = await checkMailboxConnection(session.organizationId, mb.email, creds);

    const updated = await query(
      `update mailboxes set last_error = $2, updated_at = now(),
         status = case when status='error' and $2::text is null then
           case when sent_total>0 or warmup_started_at<=now()-interval '14 days' then 'ready' else 'warming' end
           else status end
       where id = $1 and organization_id = $3 and archived_at is null and credentials_enc = $4`,
      [mb.id, result.ok ? null : result.error, session.organizationId, mb.credentials_enc],
    );

    if (!updated.rowCount)
      return Response.json({ error: 'O acesso mudou. Confira a caixa novamente.' }, { status: 409 });

    // Não exibir os detalhes de acesso da caixa gerenciada.
    if (mb.managed && !result.ok)
      return Response.json({ ok: false, error: 'Em manutenção pelo suporte.' });
    return Response.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
