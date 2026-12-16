import {
  getOverRoiAiStatusSummary,
  getOverRoiConfig,
  hasOverRoiServerCredentials,
  query,
} from '@overb2b/core';
import { getVerifiedSession } from '@/lib/auth';

export async function GET() {
  const cfg = getOverRoiConfig();
  const publicInfo = {
    oidcEnabled: cfg.oidcEnabled,
    oidcConfigured: hasOverRoiServerCredentials(cfg),
    appSwitcherEnabled: cfg.appSwitcherEnabled,
    idUrl: cfg.idUrl,
    productSlug: cfg.productSlug,
  };

  let session = null;
  try {
    session = await getVerifiedSession();
  } catch {
    session = null;
  }

  if (!session) {
    return Response.json(publicInfo, { headers: { 'Cache-Control': 'no-store' } });
  }

  const [aiStatus, orgRes, usageRes] = await Promise.all([
    getOverRoiAiStatusSummary(),
    query<{ overroi_account_status: string; owner_overroi_sub: string | null }>(
      `select overroi_account_status, owner_overroi_sub from organizations where id = $1 limit 1`,
      [session.organizationId],
    ),
    query<{ kind: string; calls: number; credits: number }>(
      `select kind, count(*)::int calls, coalesce(sum(charged_credits), 0)::int credits
       from ai_usage_logs
       where organization_id = $1 and created_at >= now() - interval '30 days'
       group by kind order by calls desc`,
      [session.organizationId],
    ),
  ]);
  const org = orgRes.rows[0];

  // Engine, model and cost belong to the operator (/api/platform).
  return Response.json(
    {
      ...publicInfo,
      linkedToOverRoi: Boolean(session.overroiSub),
      organizationAccountStatus: org?.overroi_account_status || 'active',
      organizationLinkedToOverRoi: Boolean(org?.owner_overroi_sub),
      aiReady: aiStatus.activeEngine !== 'heuristic',
      usage30d: usageRes.rows,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
