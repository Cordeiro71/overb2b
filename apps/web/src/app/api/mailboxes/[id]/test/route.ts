import { decryptJson, query, type MailboxCredentials } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';
import { testSmtpCredentials } from '@/lib/smtp-direct';

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;

    const res = await query<{ id: string; credentials_enc: string }>(
      `select id, credentials_enc from mailboxes where id = $1 and organization_id = $2`,
      [id, session.organizationId],
    );
    const mb = res.rows[0];
    if (!mb) {
      return Response.json({ error: 'Caixa não encontrada.' }, { status: 404 });
    }

    const creds = decryptJson<MailboxCredentials>(mb.credentials_enc);
    const result = await testSmtpCredentials(creds);

    await query(
      `update mailboxes set last_error = $2, updated_at = now() where id = $1`,
      [mb.id, result.ok ? null : `SMTP teste: ${result.error}`],
    );

    return Response.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
