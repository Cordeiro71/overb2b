import { checkDomainDnsHealth, mapMxProviderToGroup, query } from '@overb2b/core';
import { handleApiError, requireAdmin } from '@/lib/auth';

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;

    const mbRes = await query<{ id: string; domain: string; provider: string }>(
      `select id, domain, provider from mailboxes where id = $1 and organization_id = $2 and archived_at is null`,
      [id, session.organizationId],
    );
    const mb = mbRes.rows[0];
    if (!mb) {
      return Response.json({ error: 'Caixa não encontrada.' }, { status: 404 });
    }

    const report = await checkDomainDnsHealth(mb.domain);
    if (report.mx.failed)
      return Response.json({ error: 'O DNS não respondeu. Tente de novo em instantes.' }, { status: 503 });
    const mxGroup =
      mb.provider === 'google'
        ? 'google'
        : mb.provider === 'microsoft'
          ? 'microsoft'
          : mapMxProviderToGroup(report.mx.provider);

    await query(
      `update mailboxes
       set dns_health = $2::jsonb, dns_score = $3, mx_group = $4, dns_checked_at = now(), updated_at = now()
       where id = $1`,
      [mb.id, JSON.stringify(report), report.score, mxGroup],
    );

    return Response.json({ dnsReport: report });
  } catch (err) {
    return handleApiError(err);
  }
}
