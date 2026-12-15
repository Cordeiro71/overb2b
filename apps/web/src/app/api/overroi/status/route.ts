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

  const [aiStatus, orgRes, usageRes, breakdownRes] = await Promise.all([
    getOverRoiAiStatusSummary(),
    query<{ overroi_account_status: string; owner_overroi_sub: string | null }>(
      `select overroi_account_status, owner_overroi_sub from organizations where id = $1 limit 1`,
      [session.organizationId],
    ),
    query<{
      total_calls: string;
      total_input_tokens: string;
      total_output_tokens: string;
      total_cost_micros: string;
      total_charged_credits: string;
    }>(
      `select
         count(*)::text as total_calls,
         coalesce(sum(input_tokens), 0)::text as total_input_tokens,
         coalesce(sum(output_tokens), 0)::text as total_output_tokens,
         coalesce(sum(cost_usd_micros), 0)::text as total_cost_micros,
         coalesce(sum(charged_credits), 0)::text as total_charged_credits
       from ai_usage_logs
       where organization_id = $1
         and created_at >= now() - interval '30 days'`,
      [session.organizationId],
    ),
    query<{
      kind: string;
      model: string;
      key_source: string;
      calls: string;
      cost_micros: string;
    }>(
      `select
         kind,
         model,
         source as key_source,
         count(*)::text as calls,
         coalesce(sum(cost_usd_micros), 0)::text as cost_micros
       from ai_usage_logs
       where organization_id = $1
         and created_at >= now() - interval '30 days'
       group by kind, model, source
       order by count(*) desc
       limit 8`,
      [session.organizationId],
    ),
  ]);

  const u = usageRes.rows[0];
  const org = orgRes.rows[0];

  return Response.json(
    {
      ...publicInfo,
      linkedToOverRoi: Boolean(session.overroiSub),
      organizationAccountStatus: org?.overroi_account_status || 'active',
      organizationLinkedToOverRoi: Boolean(org?.owner_overroi_sub),
      aiStatus,
      usage30d: {
        calls: Number(u?.total_calls || 0),
        inputTokens: Number(u?.total_input_tokens || 0),
        outputTokens: Number(u?.total_output_tokens || 0),
        costUsd: Number(u?.total_cost_micros || 0) / 1_000_000,
        chargedCredits: Number(u?.total_charged_credits || 0),
        breakdown: breakdownRes.rows.map((r) => ({
          kind: r.kind,
          model: r.model,
          keySource: r.key_source,
          calls: Number(r.calls),
          costUsd: Number(r.cost_micros) / 1_000_000,
        })),
      },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
