import {
  payerSub,
  type AccountStatus,
  type AgencyClientsResponse,
  type EntitlementsResponse,
  type TeamResponse,
} from '@overroi/id-sdk';
import { getOverRoiIdClient } from './client.js';
import { getOverRoiConfig } from './config.js';

export interface OverRoiWorkspaceContext {
  linked: boolean;
  teamEnabled: boolean;
  agencyEnabled: boolean;
  entitlementsEnabled: boolean;
  payerSub: string | null;
  accountStatus: AccountStatus | null;
  productActive: boolean;
  credits: number | null;
  monthlyCredits: number | null;
  plans: Array<{ plan: string; name: string; status: string; until: string }>;
  team: TeamResponse['team'];
  teamMembersCount: number;
  agency: {
    staff: boolean;
    house: string | null;
    allClients: boolean;
    partial: boolean;
    clients: Array<{ sub: string; label: string; since: string }>;
  } | null;
}

/**
 * Fetches live OverRoi ID entitlements, team membership, and agency client roster
 * for an authenticated OverRoi `sub`. Fails gracefully (never crashes the UI if ID is unreachable).
 */
export async function getOverRoiWorkspaceContext(
  sub: string | null | undefined,
): Promise<OverRoiWorkspaceContext> {
  const cfg = getOverRoiConfig();
  const empty: OverRoiWorkspaceContext = {
    linked: Boolean(sub),
    teamEnabled: cfg.teamEnabled,
    agencyEnabled: cfg.agencyEnabled,
    entitlementsEnabled: cfg.entitlementsEnabled,
    payerSub: sub || null,
    accountStatus: null,
    productActive: false,
    credits: null,
    monthlyCredits: null,
    plans: [],
    team: null,
    teamMembersCount: 0,
    agency: null,
  };

  if (!sub) return empty;
  const client = getOverRoiIdClient();
  if (!client) return empty;

  const [entRes, teamRes, agencyRes] = await Promise.allSettled([
    client.getEntitlements({ sub }),
    cfg.teamEnabled ? client.getTeam({ sub }) : Promise.resolve(null),
    cfg.agencyEnabled ? client.getAgencyClients({ sub }) : Promise.resolve(null),
  ]);

  let ent: EntitlementsResponse | null = null;
  if (entRes.status === 'fulfilled') ent = entRes.value;

  const prod = ent?.entitlements[cfg.productSlug];
  const team = teamRes.status === 'fulfilled' ? teamRes.value : null;
  const agency: AgencyClientsResponse | null =
    agencyRes.status === 'fulfilled' ? agencyRes.value : null;

  return {
    linked: true,
    teamEnabled: cfg.teamEnabled,
    agencyEnabled: cfg.agencyEnabled,
    entitlementsEnabled: cfg.entitlementsEnabled,
    payerSub: (ent ? payerSub(ent) : null) || team?.team?.ownerSub || sub,
    accountStatus: ent?.account_status ?? null,
    productActive: Boolean(prod?.active),
    credits: typeof prod?.credits === 'number' ? prod.credits : null,
    monthlyCredits: typeof prod?.monthly_credits === 'number' ? prod.monthly_credits : null,
    plans: (prod?.plans || []).map((p) => ({
      plan: p.plan,
      name: p.name,
      status: p.status,
      until: p.until,
    })),
    team: team?.team ?? null,
    teamMembersCount: team?.members?.length ?? 0,
    agency: agency
      ? {
          staff: agency.staff,
          house: agency.house,
          allClients: agency.allClients,
          partial: agency.partial,
          clients: agency.clients,
        }
      : null,
  };
}
