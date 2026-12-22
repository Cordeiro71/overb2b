import { limitStatus } from '@overroi/id-sdk';
import { query } from '../db/pool.js';
import { getOverRoiIdClient } from './client.js';
import { getOverRoiConfig } from './config.js';

/** Keys registered for the product in OverRoi ID (Admin › Apps e planos). A missing key means zero. */
export const PLAN_LIMITS = {
  mailboxes: 'max_mailboxes',
  domains: 'max_domains',
  validations: 'validations_per_month',
  users: 'max_users',
} as const;
export type PlanLimit = keyof typeof PLAN_LIMITS;

export interface OrganizationPlan {
  /** unlinked: nobody linked the account. unavailable: OverRoi ID did not answer and there is no recent answer. */
  state: 'active' | 'none' | 'unlinked' | 'unavailable';
  admin: boolean;
  name: string | null;
  /** null is unlimited. */
  limits: Record<PlanLimit, number | null>;
  /** Start of the current cycle. Monthly quotas count from here. */
  period: string;
}

const FRESH_MS = 5 * 60_000;
const KEEP_MS = 7 * 24 * 60 * 60_000;
const all = (value: number | null) =>
  Object.fromEntries(Object.keys(PLAN_LIMITS).map((k) => [k, value])) as Record<PlanLimit, number | null>;
const monthStart = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
};
const closed = (state: OrganizationPlan['state']): OrganizationPlan => ({
  state,
  admin: false,
  name: null,
  limits: all(0),
  period: monthStart(),
});

async function fetchPlan(sub: string): Promise<{ plan: OrganizationPlan; status: string }> {
  const client = getOverRoiIdClient()!;
  const slug = getOverRoiConfig().productSlug;
  const rights = await client.getEntitlements({ sub });
  const period = limitStatus(rights, slug, PLAN_LIMITS.validations).period?.start ?? monthStart();
  if (rights.admin)
    return {
      plan: { state: 'active', admin: true, name: 'Administração', limits: all(null), period },
      status: 'active',
    };
  const blocked = Boolean(rights.account_status);
  const limits = all(0);
  for (const [name, key] of Object.entries(PLAN_LIMITS) as [PlanLimit, string][]) {
    const status = limitStatus(rights, slug, key);
    if (status.defined && !blocked)
      limits[name] = status.unlimited ? null : Math.max(0, status.limit ?? 0);
  }
  const product = rights.entitlements[slug];
  const paid = product?.plans.find((p) => !p.default && p.status !== 'canceled') ?? product?.plans[0];
  // Mailboxes are what the product sells. A plan without them does not send.
  const plan: OrganizationPlan = {
    state: limits.mailboxes === 0 ? 'none' : 'active',
    admin: false,
    name: paid?.name ?? null,
    limits,
    period,
  };
  return { plan, status: rights.account_status ?? 'active' };
}

/**
 * Plan of the account that owns the organization. OverRoi ID decides, this keeps the last answer so a short
 * failure there does not stop anybody. An installation without OverRoi ID credentials has no limits.
 */
export async function organizationPlan(
  organizationId: string,
  mode: 'cached' | 'fresh' = 'cached',
): Promise<OrganizationPlan> {
  if (!getOverRoiIdClient())
    return { state: 'active', admin: false, name: null, limits: all(null), period: monthStart() };
  const { rows } = await query<{
    sub: string | null;
    plan_snapshot: OrganizationPlan | null;
    age: string | null;
  }>(
    `select owner_overroi_sub sub, plan_snapshot, extract(epoch from now()-plan_checked_at)*1000 age
     from organizations where id=$1`,
    [organizationId],
  );
  const row = rows[0];
  if (!row) return closed('none');
  const age = row.age === null ? Infinity : Number(row.age);
  if (mode === 'cached' && row.plan_snapshot && age < FRESH_MS) return row.plan_snapshot;
  let plan: OrganizationPlan;
  let status: string | null = null;
  try {
    if (row.sub) ({ plan, status } = await fetchPlan(row.sub));
    else plan = closed('unlinked');
  } catch {
    return row.plan_snapshot && age < KEEP_MS ? row.plan_snapshot : closed('unavailable');
  }
  await query(
    'update organizations set plan_snapshot=$2::jsonb,plan_checked_at=now(),plan_active=$3,overroi_account_status=coalesce($4,overroi_account_status) where id=$1 and owner_overroi_sub is not distinct from $5',
    [organizationId, JSON.stringify(plan), plan.state === 'active', status, row.sub],
  );
  return plan;
}

/** Mailboxes in use, being prepared or cancelled but still paid for. All of them take a place in the plan. */
export async function mailboxSlots(
  organizationId: string,
  run: (sql: string, params: unknown[]) => Promise<{ rows: { n: number }[] }> = query,
): Promise<number> {
  const { rows } = await run(
    `select ((select count(*) from mailboxes where organization_id=$1 and (archived_at is null or paid_until>now()))
       + (select count(*) from mailbox_orders where organization_id=$1 and status in ('queued','creating')))::int n`,
    [organizationId],
  );
  return rows[0].n;
}
