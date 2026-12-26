import { checkDomainDnsHealth, mapMxProviderToGroup, query } from '@overb2b/core';
import { handleApiError, requireAdmin } from '@/lib/auth';

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAdmin();
    const { id } = await context.params;

    const mbRes = await query<{ id: string; domain: string; provider: string }>(
      `select id, domain, provider from mailboxes
       where id = $1 and organization_id = $2 and archived_at is null`,
      [id, session.organizationId],
    );
    const mb = mbRes.rows[0];
    if (!mb) {
      return Response.json({ error: 'Caixa não encontrada.' }, { status: 404 });
    }

    const report = await checkDomainDnsHealth(mb.domain);
    const mxGroup =
      mb.provider === 'google'
        ? 'google'
        : mb.provider === 'microsoft'
          ? 'microsoft'
          : mapMxProviderToGroup(report.mx.provider);

    const saved = await query(
      `update mailboxes
       set dns_health = $2::jsonb, dns_score = $3, mx_group = $4, dns_checked_at = now(), updated_at = now()
       where id = $1 and organization_id = $5 and archived_at is null and domain = $6`,
      [mb.id, JSON.stringify(report), report.score, mxGroup, session.organizationId, mb.domain],
    );
    if (!saved.rowCount) return Response.json({ error: 'Caixa não encontrada.' }, { status: 404 });

    return Response.json({ dnsReport: report });
  } catch (err) {
    return handleApiError(err);
  }
}
