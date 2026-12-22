import {
  createOverRoiId,
  hasCredits,
  payerSub,
  type AccountStatus,
  type ChargeAiResponse,
  type EntitlementsResponse,
} from '@overroi/id-sdk';
import { query } from '../db/pool.js';
import { getOverRoiConfig, hasOverRoiServerCredentials } from './config.js';

type OverRoiClientBundle = ReturnType<typeof createOverRoiId>;

let cachedKey = '';
let cachedClient: OverRoiClientBundle | null = null;

/**
 * Returns a server-only singleton `@overroi/id-sdk` client when credentials are configured.
 * Automatically re-instantiates if environment variables change (helpful in tests and hot reload).
 */
export function getOverRoiIdClient(): OverRoiClientBundle | null {
  const cfg = getOverRoiConfig();
  if (!hasOverRoiServerCredentials(cfg)) return null;

  const key = `${cfg.idUrl}|${cfg.clientId}|${cfg.clientSecret.length}`;
  if (cachedClient && cachedKey === key) {
    return cachedClient;
  }

  cachedClient = createOverRoiId({
    baseUrl: cfg.idUrl,
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    timeoutMs: 5_000,
    cacheTtlMs: 30_000,
  });
  cachedKey = key;
  return cachedClient;
}

export interface AiEntitlementCheck {
  allowed: boolean;
  enforced: boolean;
  payerSub: string | null;
  accountStatus: AccountStatus | null;
  credits: number | null;
  admin: boolean;
  reason?: string;
}

/**
 * Checks whether an OverRoi ID account (or its team payer) has an active account and
 * positive AI credit balance for OverB2B before executing an AI call.
 */
export async function checkOverRoiAiAccess(
  sub: string | null | undefined,
  organizationId?: string | null,
): Promise<AiEntitlementCheck> {
  const cfg = getOverRoiConfig();
  if (!cfg.entitlementsEnabled) {
    return {
      allowed: true,
      enforced: false,
      payerSub: sub || null,
      accountStatus: null,
      credits: null,
      admin: false,
    };
  }

  const client = getOverRoiIdClient();
  if (!client) {
    return {
      allowed: false,
      enforced: true,
      payerSub: sub || null,
      accountStatus: null,
      credits: 0,
      admin: false,
      reason: 'Credenciais do OverRoi ID não configuradas no servidor.',
    };
  }

  if (!sub) {
    return {
      allowed: false,
      enforced: true,
      payerSub: null,
      accountStatus: null,
      credits: 0,
      admin: false,
      reason: 'Conta sem vínculo com OverRoi ID para faturamento de créditos de IA.',
    };
  }

  try {
    const ent: EntitlementsResponse = await client.getEntitlements({ sub });
    const resolvedPayer = payerSub(ent) || sub;
    const status = ent.account_status ?? null;

    if (organizationId) {
      await syncOrganizationAccountStatus(organizationId, status ?? 'active', sub);
    }

    if (status === 'blocked' || status === 'refused' || status === 'app_not_allowed' || status === 'pending') {
      return {
        allowed: false,
        enforced: true,
        payerSub: resolvedPayer,
        accountStatus: status,
        credits: 0,
        admin: Boolean(ent.admin),
        reason: `Conta indisponível no OverRoi ID (${status}).`,
      };
    }

    const productEnt = ent.entitlements[cfg.productSlug];
    const credits = productEnt?.credits ?? 0;
    const allowed = hasCredits(ent, cfg.productSlug);

    return {
      allowed,
      enforced: true,
      payerSub: resolvedPayer,
      accountStatus: status,
      credits,
      admin: Boolean(ent.admin),
      reason: allowed
        ? undefined
        : 'Saldo de créditos de IA esgotado no OverRoi ID. Recarregue seus créditos para continuar.',
    };
  } catch (err) {
    const code = err instanceof Error ? err.message.slice(0, 120) : 'id_unreachable';
    console.warn(`[OverRoiID] Falha ao consultar direitos de IA (${code}).`);
    return {
      allowed: false,
      enforced: true,
      payerSub: sub,
      accountStatus: null,
      credits: null,
      admin: false,
      reason: 'Não foi possível validar créditos de IA no OverRoi ID no momento.',
    };
  }
}

export async function chargeOverRoiAiUsage(input: {
  payerSub: string;
  actorSub?: string | null;
  costUsdMicros: number;
  model: string;
  kind: string;
  inputTokens: number;
  outputTokens: number;
  idempotencyKey: string;
}): Promise<ChargeAiResponse | null> {
  const cfg = getOverRoiConfig();
  if (!cfg.entitlementsEnabled || !input.payerSub || input.costUsdMicros <= 0) {
    return null;
  }

  const client = getOverRoiIdClient();
  if (!client) return null;

  try {
    return await client.chargeAi({
      sub: input.payerSub,
      actorSub: input.actorSub && input.actorSub !== input.payerSub ? input.actorSub : undefined,
      product: cfg.productSlug,
      costUsdMicros: Math.max(1, Math.floor(input.costUsdMicros)),
      model: input.model,
      kind: input.kind,
      units: {
        input_tokens: input.inputTokens,
        output_tokens: input.outputTokens,
      },
      idempotencyKey: input.idempotencyKey,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message.slice(0, 140) : 'charge_error';
    console.warn(`[OverRoiID] Falha ao registrar cobrança de IA (${msg}).`);
    return null;
  }
}

/** Only the account that owns the organization decides. A client or a member never stops everybody else. */
export async function syncOrganizationAccountStatus(
  organizationId: string,
  status: string,
  sub: string,
): Promise<void> {
  try {
    await query(
      `update organizations set overroi_account_status = $2, updated_at = now() where id = $1 and owner_overroi_sub = $3 and overroi_account_status is distinct from $2`,
      [organizationId, status, sub],
    );
  } catch {
    // Best-effort mirror; do not crash callers when DB isn't active (e.g. unit tests)
  }
}
