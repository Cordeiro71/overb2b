import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createOverRoiOidc, type OverRoiOidcClient } from '@overroi/id-sdk/oidc';
import { getOverRoiConfig, hasOverRoiServerCredentials } from '@overb2b/core';

export const OIDC_TX_COOKIE_NAME = 'overb2b_oidc_tx';
export const OIDC_NEXT_COOKIE_NAME = 'overb2b_oidc_next';
export const OIDC_LINK_COOKIE_NAME = 'overb2b_oidc_link';

function getAppSecret(): string {
  return process.env.APP_SECRET || 'overb2b-dev-jwt-secret-change-in-production';
}

export function getOidcSealingKey(): Uint8Array {
  const digest = createHash('sha256').update(`${getAppSecret()}:overroi-oidc-tx-v1`).digest();
  return new Uint8Array(digest);
}

// Só a leitura pública de descoberta pode ser repetida. O sinal original mantém
// o prazo total de 6 s, inclusive se a primeira tentativa já consumiu parte dele.
const fetchOidc: typeof fetch = async (input, init) => {
  if (typeof input !== 'string' || !input.endsWith('/.well-known/openid-configuration') ||
      (init?.method ?? 'GET') !== 'GET') {
    return fetch(input, init);
  }

  try {
    const response = await fetch(input, init);
    if (![502, 503, 504].includes(response.status) || response.headers.has('retry-after')) {
      return response;
    }
    await response.body?.cancel();
  } catch (error) {
    const cause = error instanceof Error ? error.cause : null;
    if (!cause || typeof cause !== 'object' || !('code' in cause) ||
        !['ECONNRESET', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_SOCKET'].includes(String(cause.code))) {
      throw error;
    }
  }
  const timeout = AbortSignal.timeout(1500);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(input, { ...init, signal });
};

export function getOverRoiOidcClient(): OverRoiOidcClient | null {
  const cfg = getOverRoiConfig();
  if (!cfg.oidcEnabled || !hasOverRoiServerCredentials(cfg)) {
    return null;
  }

  return createOverRoiOidc({
    issuer: cfg.idUrl,
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    redirectUri: cfg.oidcRedirectUri,
    scope: 'openid email profile',
    timeoutMs: 6_000,
    fetch: fetchOidc,
  });
}

export function isSecureCookieEnv(): boolean {
  const appUrl = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || '';
  return process.env.NODE_ENV === 'production' && appUrl.startsWith('https://');
}

export interface LinkIntentPayload {
  userId: string;
  organizationId: string;
  exp: number;
}

export function sealLinkIntent(userId: string, organizationId: string): string {
  const payload: LinkIntentPayload = {
    userId,
    organizationId,
    exp: Math.floor(Date.now() / 1000) + 600,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', `${getAppSecret()}:oidc-link`).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function openLinkIntent(raw: string | undefined | null): LinkIntentPayload | null {
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = createHmac('sha256', `${getAppSecret()}:oidc-link`).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as LinkIntentPayload;
    if (!parsed.userId || !parsed.organizationId || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
