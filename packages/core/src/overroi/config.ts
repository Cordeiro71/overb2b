export type OverRoiAiKeysSource = 'env' | 'id';

export interface OverRoiConfig {
  /** Liga entrada OIDC via OverRoi ID (`OVERROI_ID_ENABLED=true|on`). */
  oidcEnabled: boolean;
  /** Origem das chaves de IA: 'env' (reserva) ou 'id' (Cofre de Chaves do OverRoi ID). */
  aiKeysSource: OverRoiAiKeysSource;
  /** Liga verificação de plano/créditos e cobrança real de IA no OverRoi ID (`OVERROI_ENTITLEMENTS=on|true`). */
  entitlementsEnabled: boolean;
  /** Liga o seletor de apps do ecossistema na barra superior (`OVERROI_APP_SWITCHER_ENABLED=true|on`). */
  appSwitcherEnabled: boolean;
  /** Liga o endpoint de back-channel logout do OverRoi ID (`OVERROI_BACKCHANNEL_LOGOUT_ENABLED=true|on`). */
  backchannelLogoutEnabled: boolean;
  /** Liga sincronização de equipes e pagador via OverRoi ID (`OVERB2B_OVERROI_TEAM_ENABLED=true|on`). */
  teamEnabled: boolean;
  /** Liga sincronização de clientes da agência via OverRoi ID (`OVERB2B_OVERROI_AGENCY_ENABLED=true|on`). */
  agencyEnabled: boolean;
  /** Liga o overlay universal OverAssist (`OVERASSIST_ENABLED=true`). */
  overAssistEnabled: boolean;
  /** Origem HTTPS do OverAssist (padrão https://assist.overroi.app). */
  overAssistOrigin: string;
  /** Liga a porta oficial de bots /overroi/v1 (`OVERB2B_BOT_API_ENABLED=true`). */
  botApiEnabled: boolean;
  /** Lista de client_ids autorizados a chamar /overroi/v1 (ex.: overroi-bots). */
  botApiClientIds: string[];
  /** URL base do OverRoi ID (ex.: https://id.overroi.app). */
  idUrl: string;
  /** Client ID OIDC / API do OverB2B registrado no OverRoi ID. */
  clientId: string;
  /** Client Secret do OverB2B (somente no servidor, nunca no navegador). */
  clientSecret: string;
  /** Slug do produto no catálogo do OverRoi ID (padrão 'overb2b'). */
  productSlug: string;
  /** Origem pública do OverB2B (usada no redirect_uri, audience da Bot API e HTTP-Referer do OpenRouter). */
  appUrl: string;
  /** Callback OIDC exata registrada no OverRoi ID. Nunca derivada de Host. */
  oidcRedirectUri: string;
  /** Provedor preferido no cofre do OverRoi ID (padrão 'openrouter'). */
  aiProvider: string;
  /** Modelo rápido/barato para triagem de Unibox (OpenRouter slug). */
  aiModelFast: string;
  /** Modelo principal para redação de cold email e rascunhos de Unibox (OpenRouter slug). */
  aiModelCopy: string;
  /** Chave de reserva via env quando aiKeysSource='env' ou cofre indisponível. */
  envFallbackApiKey: string;
  /** Base URL OpenAI-compatible para a chave de reserva via env. */
  envFallbackBaseUrl: string;
}

function parseFlag(value: string | undefined): boolean {
  const norm = String(value || '').trim().toLowerCase();
  return norm === 'true' || norm === 'on';
}

function parseStrictTrue(value: string | undefined): boolean {
  return String(value || '').trim() === 'true';
}

function stripTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function getOverRoiConfig(): OverRoiConfig {
  const idUrl = stripTrailingSlash(process.env.OVERROI_ID_URL || 'https://id.overroi.app');
  const appUrl = stripTrailingSlash(
    process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
  );
  const rawSource = String(process.env.OVERROI_AI_KEYS_SOURCE || 'env')
    .trim()
    .toLowerCase();
  const rawEnt = String(process.env.OVERROI_ENTITLEMENTS || 'off')
    .trim()
    .toLowerCase();
  const botApiClientIds = String(process.env.OVERB2B_API_CLIENT_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    oidcEnabled: parseFlag(process.env.OVERROI_ID_ENABLED),
    aiKeysSource: rawSource === 'id' ? 'id' : 'env',
    entitlementsEnabled: rawEnt === 'on' || rawEnt === 'true',
    appSwitcherEnabled: parseFlag(process.env.OVERROI_APP_SWITCHER_ENABLED),
    backchannelLogoutEnabled: parseFlag(process.env.OVERROI_BACKCHANNEL_LOGOUT_ENABLED),
    teamEnabled: parseFlag(process.env.OVERB2B_OVERROI_TEAM_ENABLED),
    agencyEnabled: parseFlag(process.env.OVERB2B_OVERROI_AGENCY_ENABLED),
    overAssistEnabled: parseStrictTrue(process.env.OVERASSIST_ENABLED),
    overAssistOrigin: stripTrailingSlash(
      process.env.OVERASSIST_ORIGIN || 'https://assist.overroi.app',
    ),
    botApiEnabled: parseStrictTrue(process.env.OVERB2B_BOT_API_ENABLED),
    botApiClientIds,
    idUrl,
    clientId: (process.env.OVERROI_ID_CLIENT_ID || '').trim(),
    clientSecret: (process.env.OVERROI_ID_CLIENT_SECRET || '').trim(),
    productSlug: (process.env.OVERROI_ID_PRODUCT_SLUG || 'overb2b').trim().toLowerCase(),
    appUrl,
    oidcRedirectUri: stripTrailingSlash(
      process.env.OVERROI_ID_REDIRECT_URI || `${appUrl}/api/auth/overroi/callback`,
    ),
    aiProvider: (process.env.OVERB2B_AI_PROVIDER || 'openrouter').trim().toLowerCase(),
    aiModelFast: (process.env.OVERB2B_AI_MODEL_FAST || 'google/gemini-2.5-flash-lite').trim(),
    aiModelCopy: (process.env.OVERB2B_AI_MODEL_COPY || 'google/gemini-2.5-flash').trim(),
    envFallbackApiKey: (
      process.env.OPENROUTER_API_KEY ||
      process.env.OVERB2B_AI_API_KEY ||
      ''
    ).trim(),
    envFallbackBaseUrl: stripTrailingSlash(
      process.env.OVERB2B_AI_BASE_URL || 'https://openrouter.ai/api/v1',
    ),
  };
}

export function hasOverRoiServerCredentials(cfg: OverRoiConfig = getOverRoiConfig()): boolean {
  return Boolean(cfg.idUrl && cfg.clientId && cfg.clientSecret);
}
