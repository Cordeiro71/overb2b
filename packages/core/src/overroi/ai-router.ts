import { organizationPlan } from './plan.js';
import { randomUUID } from 'node:crypto';
import type { AiKey } from '@overroi/id-sdk';
import { query } from '../db/pool.js';
import { calculateAiCostMicros, type RawCompletionUsage } from './ai-cost.js';
import { chargeOverRoiAiUsage, checkOverRoiAiAccess, getOverRoiIdClient } from './client.js';
import { getOverRoiConfig, hasOverRoiServerCredentials, type OverRoiAiKeysSource } from './config.js';

export type AiEngineSource = 'overroi_vault' | 'env_fallback' | 'heuristic';
export type AiSlot = 'fast' | 'copy';
export type AiUsageKind = 'triage' | 'draft' | 'copywriter';

export interface AiCallContext {
  organizationId?: string | null;
  clientId?: string | null;
  /** OverRoi ID `sub` of the paying account (client payer or organization owner). */
  payerSub?: string | null;
  /** OverRoi ID `sub` of the human operator/agency manager when acting for a client. */
  actorSub?: string | null;
  idempotencyKey?: string;
}

export interface ResolvedAiRoute {
  source: 'overroi_vault' | 'env_fallback';
  stale: boolean;
  provider: string;
  apiKey: string;
  baseUrl: string;
  keyId: string | null;
  updatedAt: string | null;
}

export interface RoutedAiCompletionResult {
  ok: boolean;
  blocked?: boolean;
  blockReason?: string;
  text: string;
  engine: AiEngineSource;
  provider: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsdMicros: number;
  chargedCredits: number | null;
}

const OPENAI_COMPATIBLE_PROVIDERS = [
  'openrouter',
  'openai',
  'deepseek',
  'groq',
  'together',
  'xai',
  'mistral',
];

function isSafeAiBaseUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return true;
    if (
      u.protocol === 'http:' &&
      process.env.NODE_ENV !== 'production' &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function normalizeModelForProvider(provider: string, model: string): string {
  const trimmed = model.trim();
  if (provider === 'openrouter') return trimmed;
  // Direct providers like OpenAI or DeepSeek expect bare model names without `provider/` prefix
  const prefix = `${provider}/`;
  if (trimmed.toLowerCase().startsWith(prefix)) {
    return trimmed.slice(prefix.length);
  }
  return trimmed;
}

function pickBestVaultKey(keys: AiKey[], preferredProvider: string): AiKey | null {
  const valid = keys.filter(
    (k) =>
      k.key &&
      k.baseUrl &&
      isSafeAiBaseUrl(k.baseUrl) &&
      OPENAI_COMPATIBLE_PROVIDERS.includes(k.provider.toLowerCase()),
  );
  if (valid.length === 0) return null;

  const exact = valid.find((k) => k.provider.toLowerCase() === preferredProvider.toLowerCase());
  if (exact) return exact;

  // Prefer OpenRouter next because it supports multi-vendor model slugs natively
  const openrouter = valid.find((k) => k.provider.toLowerCase() === 'openrouter');
  if (openrouter) return openrouter;

  return valid[0];
}

/**
 * Resolves the active AI provider credentials according to OverRoi Governance:
 * 1. OverRoi ID Key Vault (`GET /api/v1/ai/keys`, with SDK in-memory TTL + stale cache) when `OVERB2B_OVERROI_AI_KEYS_SOURCE=id`.
 * 2. Environment fallback (`OPENROUTER_API_KEY` / `OVERB2B_AI_API_KEY`).
 * 3. `null` (caller falls back gracefully to deterministic PT-BR heuristics).
 */
export async function resolveAiRoute(): Promise<ResolvedAiRoute | null> {
  const cfg = getOverRoiConfig();

  if (cfg.aiKeysSource === 'id') {
    const client = getOverRoiIdClient();
    if (client) {
      try {
        const res = await client.getAiKeys();
        const picked = pickBestVaultKey(res.keys, cfg.aiProvider);
        if (picked) {
          return {
            source: 'overroi_vault',
            stale: res.stale,
            provider: picked.provider.toLowerCase(),
            apiKey: picked.key,
            baseUrl: picked.baseUrl.replace(/\/+$/, ''),
            keyId: picked.keyId || null,
            updatedAt: picked.updatedAt || null,
          };
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message.slice(0, 120) : 'vault_error';
        console.warn(`[OverRoiAI] Cofre de chaves do OverRoi ID indisponível (${msg}); tentando reserva.`);
      }
    }
  }

  if (cfg.envFallbackApiKey && isSafeAiBaseUrl(cfg.envFallbackBaseUrl)) {
    return {
      source: 'env_fallback',
      stale: false,
      provider: cfg.aiProvider,
      apiKey: cfg.envFallbackApiKey,
      baseUrl: cfg.envFallbackBaseUrl,
      keyId: null,
      updatedAt: null,
    };
  }

  return null;
}

export interface OverRoiAiStatusSummary {
  configuredSource: OverRoiAiKeysSource;
  activeEngine: AiEngineSource;
  vaultReachable: boolean;
  vaultStale: boolean;
  activeProvider: string | null;
  availableVaultProviders: string[];
  keyId: string | null;
  keyUpdatedAt: string | null;
  modelFast: string;
  modelCopy: string;
  entitlementsEnabled: boolean;
  oidcEnabled: boolean;
  oidcConfigured: boolean;
  appSwitcherEnabled: boolean;
  backchannelLogoutEnabled: boolean;
  teamEnabled: boolean;
  agencyEnabled: boolean;
  overAssistEnabled: boolean;
  botApiEnabled: boolean;
  idUrl: string;
  productSlug: string;
}

/**
 * Returns non-sensitive operational telemetry about OverRoi ID AI routing for Settings UI.
 * Never returns API keys, tokens, or secrets.
 */
export async function getOverRoiAiStatusSummary(): Promise<OverRoiAiStatusSummary> {
  const cfg = getOverRoiConfig();
  let vaultReachable = false;
  let vaultStale = false;
  let availableVaultProviders: string[] = [];
  let activeRoute: ResolvedAiRoute | null = null;

  if (cfg.aiKeysSource === 'id') {
    const client = getOverRoiIdClient();
    if (client) {
      try {
        const res = await client.getAiKeys();
        vaultReachable = true;
        vaultStale = res.stale;
        availableVaultProviders = res.keys.map((k) => k.provider);
        const picked = pickBestVaultKey(res.keys, cfg.aiProvider);
        if (picked) {
          activeRoute = {
            source: 'overroi_vault',
            stale: res.stale,
            provider: picked.provider.toLowerCase(),
            apiKey: '***redacted***',
            baseUrl: picked.baseUrl,
            keyId: picked.keyId || null,
            updatedAt: picked.updatedAt || null,
          };
        }
      } catch {
        vaultReachable = false;
      }
    }
  }

  if (!activeRoute && cfg.envFallbackApiKey && isSafeAiBaseUrl(cfg.envFallbackBaseUrl)) {
    activeRoute = {
      source: 'env_fallback',
      stale: false,
      provider: cfg.aiProvider,
      apiKey: '***redacted***',
      baseUrl: cfg.envFallbackBaseUrl,
      keyId: null,
      updatedAt: null,
    };
  }

  return {
    configuredSource: cfg.aiKeysSource,
    activeEngine: activeRoute ? activeRoute.source : 'heuristic',
    vaultReachable,
    vaultStale,
    activeProvider: activeRoute?.provider ?? null,
    availableVaultProviders,
    keyId: activeRoute?.keyId ?? null,
    keyUpdatedAt: activeRoute?.updatedAt ?? null,
    modelFast: cfg.aiModelFast,
    modelCopy: cfg.aiModelCopy,
    entitlementsEnabled: cfg.entitlementsEnabled,
    oidcEnabled: cfg.oidcEnabled,
    oidcConfigured: hasOverRoiServerCredentials(cfg),
    appSwitcherEnabled: cfg.appSwitcherEnabled,
    backchannelLogoutEnabled: cfg.backchannelLogoutEnabled,
    teamEnabled: cfg.teamEnabled,
    agencyEnabled: cfg.agencyEnabled,
    overAssistEnabled: cfg.overAssistEnabled,
    botApiEnabled: cfg.botApiEnabled,
    idUrl: cfg.idUrl,
    productSlug: cfg.productSlug,
  };
}

/**
 * Executes a routed AI chat completion through the OverRoi ID Key Vault (OpenRouter / OpenAI-compatible),
 * verifies OverRoi ID credits before calling when entitlements are enabled, calculates exact USD micro cost,
 * bills `chargeAi` on OverRoi ID, and records an audit ledger row in `ai_usage_logs`.
 */
export async function runRoutedAiCompletion(input: {
  slot: AiSlot;
  kind: AiUsageKind;
  systemPrompt: string;
  userPrompt: string;
  jsonMode?: boolean;
  temperature?: number;
  maxTokens?: number;
  context?: AiCallContext;
}): Promise<RoutedAiCompletionResult> {
  const cfg = getOverRoiConfig();
  const ctx = input.context || {};

  // 1. The plan includes the product, then the credits cover the call (OVERROI_ENTITLEMENTS=on).
  const plan = ctx.organizationId ? await organizationPlan(ctx.organizationId) : null;
  const closed = plan?.state === 'none' || plan?.state === 'unlinked';
  const access = closed
    ? { allowed: false, payerSub: null, reason: 'A IA faz parte dos planos do OverB2B. Veja os planos em Organização.' }
    : await checkOverRoiAiAccess(ctx.payerSub, ctx.organizationId);
  if (!access.allowed) {
    return {
      ok: false,
      blocked: true,
      blockReason: access.reason || 'Créditos de IA insuficientes no OverRoi ID.',
      text: '',
      engine: 'heuristic',
      provider: null,
      model: null,
      inputTokens: 0,
      outputTokens: 0,
      costUsdMicros: 0,
      chargedCredits: null,
    };
  }

  // 2. Resolve key from OverRoi ID Key Vault (or env fallback)
  const route = await resolveAiRoute();
  if (!route) {
    return {
      ok: false,
      text: '',
      engine: 'heuristic',
      provider: null,
      model: null,
      inputTokens: 0,
      outputTokens: 0,
      costUsdMicros: 0,
      chargedCredits: null,
    };
  }

  const rawModel = input.slot === 'fast' ? cfg.aiModelFast : cfg.aiModelCopy;
  const model = normalizeModelForProvider(route.provider, rawModel);
  const endpoint = `${route.baseUrl}/chat/completions`;
  const isOpenRouter = route.baseUrl.toLowerCase().includes('openrouter.ai');

  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: input.systemPrompt },
      { role: 'user', content: input.userPrompt },
    ],
    temperature: input.temperature ?? (input.slot === 'fast' ? 0.1 : 0.65),
    max_tokens: input.maxTokens ?? (input.slot === 'fast' ? 500 : 750),
  };

  if (input.jsonMode) {
    body.response_format = { type: 'json_object' };
  }
  if (isOpenRouter) {
    body.usage = { include: true };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${route.apiKey}`,
  };
  if (isOpenRouter) {
    headers['HTTP-Referer'] = cfg.appUrl;
    headers['X-Title'] = 'OverB2B';
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });

    if (!res.ok) {
      console.warn(`[OverRoiAI] Provedor ${route.provider} retornou HTTP ${res.status} (${input.kind}).`);
      return {
        ok: false,
        text: '',
        engine: 'heuristic',
        provider: route.provider,
        model,
        inputTokens: 0,
        outputTokens: 0,
        costUsdMicros: 0,
        chargedCredits: null,
      };
    }

    const payload = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string | null } }>;
      usage?: RawCompletionUsage;
    };

    const text = (payload.choices?.[0]?.message?.content || '').trim();
    const actualModel = payload.model || model;
    const inputTokens = Math.max(0, Number(payload.usage?.prompt_tokens) || 0);
    const outputTokens = Math.max(0, Number(payload.usage?.completion_tokens) || 0);
    const costUsdMicros = calculateAiCostMicros(actualModel, inputTokens, outputTokens, payload.usage);

    // 3. Record the use first, so a charge that fails can be tried again with the same key.
    const idempotencyKey = ctx.idempotencyKey || `overb2b:${input.kind}:${randomUUID()}`;
    const effectivePayerSub = access.payerSub || ctx.payerSub || null;
    const chargeable = Boolean(cfg.entitlementsEnabled && effectivePayerSub && costUsdMicros > 0);
    let chargedCredits: number | null = null;

    if (ctx.organizationId) {
      try {
        await query(
          `insert into ai_usage_logs (
             organization_id, client_id, payer_sub, actor_sub, kind, provider, model, source,
             input_tokens, output_tokens, cost_usd_micros, charge_pending, idempotency_key
           ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
           on conflict (idempotency_key) do nothing`,
          [
            ctx.organizationId,
            ctx.clientId ?? null,
            effectivePayerSub,
            ctx.actorSub ?? null,
            input.kind,
            route.provider,
            actualModel,
            route.source,
            inputTokens,
            outputTokens,
            costUsdMicros,
            chargeable,
            idempotencyKey,
          ],
        );
      } catch (err) {
        // The answer is still useful, but a cost nobody sees must at least reach the log.
        console.error('[OverRoiAI] Uso de IA não registrado:', err instanceof Error ? err.message : err);
      }
    }

    // 4. Report the real cost to OverRoi ID for the credit deduction
    if (chargeable) {
      const charge = await chargeOverRoiAiUsage({
        payerSub: effectivePayerSub!,
        actorSub: ctx.actorSub,
        costUsdMicros,
        model: actualModel,
        kind: input.kind,
        inputTokens,
        outputTokens,
        idempotencyKey,
      });
      if (charge) {
        chargedCredits = charge.chargedCredits;
        await settleCharge(idempotencyKey, chargedCredits);
      }
    }

    if (!text) {
      return {
        ok: false,
        text: '',
        engine: 'heuristic',
        provider: route.provider,
        model: actualModel,
        inputTokens,
        outputTokens,
        costUsdMicros,
        chargedCredits,
      };
    }

    return {
      ok: true,
      text,
      engine: route.source,
      provider: route.provider,
      model: actualModel,
      inputTokens,
      outputTokens,
      costUsdMicros,
      chargedCredits,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message.slice(0, 120) : 'ai_fetch_error';
    console.warn(`[OverRoiAI] Falha na chamada ao provedor ${route.provider} (${msg}).`);
    return {
      ok: false,
      text: '',
      engine: 'heuristic',
      provider: route.provider,
      model,
      inputTokens: 0,
      outputTokens: 0,
      costUsdMicros: 0,
      chargedCredits: null,
    };
  }
}

async function settleCharge(idempotencyKey: string, credits: number): Promise<void> {
  await query(
    'update ai_usage_logs set charged_credits=$2,charge_pending=false where idempotency_key=$1',
    [idempotencyKey, Math.round(credits) || 0],
  ).catch(() => {});
}

/** Charges again what OverRoi ID could not confirm. The key is the same, so nothing is charged twice. */
export async function retryPendingAiCharges(limit = 20): Promise<number> {
  const { rows } = await query<{
    payer_sub: string;
    actor_sub: string | null;
    cost_usd_micros: number;
    model: string;
    kind: string;
    input_tokens: number;
    output_tokens: number;
    idempotency_key: string;
  }>(
    `select payer_sub,actor_sub,cost_usd_micros,model,kind,input_tokens,output_tokens,idempotency_key
     from ai_usage_logs where charge_pending and payer_sub is not null
       and created_at between now()-interval '7 days' and now()-interval '2 minutes'
     order by created_at limit $1`,
    [limit],
  );
  let settled = 0;
  for (const row of rows) {
    const charge = await chargeOverRoiAiUsage({
      payerSub: row.payer_sub,
      actorSub: row.actor_sub,
      costUsdMicros: row.cost_usd_micros,
      model: row.model,
      kind: row.kind,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      idempotencyKey: row.idempotency_key,
    });
    // OverRoi ID is away. The rest would fail too.
    if (!charge) break;
    await settleCharge(row.idempotency_key, charge.chargedCredits);
    settled += 1;
  }
  return settled;
}
