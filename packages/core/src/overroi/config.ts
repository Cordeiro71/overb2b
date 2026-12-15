export type OverRoiAiKeysSource = 'env' | 'id';

export interface OverRoiConfig {
  /** Liga entrada OIDC via OverRoi ID (desligado por padrão). */
  oidcEnabled: boolean;
  /** Origem das chaves de IA: 'env' (padrão seguro) ou 'id' (Cofre de Chaves do OverRoi ID). */
  aiKeysSource: OverRoiAiKeysSource;
  /** Liga verificação de plano/créditos e cobrança real de IA no OverRoi ID ('off' por padrão). */
  entitlementsEnabled: boolean;
  /** Liga o seletor de apps do ecossistema na barra superior (desligado por padrão). */
  appSwitcherEnabled: boolean;
  /** Liga o endpoint de back-channel logout do OverRoi ID (desligado por padrão). */
  backchannelLogoutEnabled: boolean;
  /** URL base do OverRoi ID (ex.: https://id.overroi.app). */
  idUrl: string;
  /** Client ID OIDC / API do OverB2B registrado no OverRoi ID. */
  clientId: string;
  /** Client Secret do OverB2B (somente no servidor, nunca no navegador). */
  clientSecret: string;
  /** Slug do produto no catálogo do OverRoi ID (padrão 'overb2b'). */
  productSlug: string;
  /** Origem pública do OverB2B (usada no redirect_uri e HTTP-Referer do OpenRouter). */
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

function parseBool(value: string | undefined): boolean {
  return String(value || '').trim().toLowerCase() === 'true';
}

function stripTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function getOverRoiConfig(): OverRoiConfig {
  const idUrl = stripTrailingSlash(process.env.OVERROI_ID_URL || 'https://id.overroi.app');
  const appUrl = stripTrailingSlash(process.env.APP_URL || 'http://localhost:3000');
  const rawSource = String(process.env.OVERB2B_OVERROI_AI_KEYS_SOURCE || 'env')
    .trim()
    .toLowerCase();
  const rawEnt = String(process.env.OVERB2B_OVERROI_ENTITLEMENTS || 'off')
    .trim()
    .toLowerCase();

  return {
    oidcEnabled: parseBool(process.env.OVERB2B_OVERROI_ID_ENABLED),
    aiKeysSource: rawSource === 'id' ? 'id' : 'env',
    entitlementsEnabled: rawEnt === 'on' || rawEnt === 'true',
    appSwitcherEnabled: parseBool(process.env.OVERB2B_OVERROI_APP_SWITCHER_ENABLED),
    backchannelLogoutEnabled: parseBool(process.env.OVERB2B_OVERROI_BACKCHANNEL_LOGOUT_ENABLED),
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
