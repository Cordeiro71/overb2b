import { createHash } from 'node:crypto';
import { createOverRoiOidc, type OverRoiOidcClient } from '@overroi/id-sdk/oidc';
import { getOverRoiConfig, hasOverRoiServerCredentials } from '@overb2b/core';

export const OIDC_TX_COOKIE_NAME = 'overb2b_oidc_tx';
export const OIDC_NEXT_COOKIE_NAME = 'overb2b_oidc_next';

export function getOidcSealingKey(): Uint8Array {
  const secret = process.env.APP_SECRET || 'overb2b-dev-jwt-secret-change-in-production';
  const digest = createHash('sha256').update(`${secret}:overroi-oidc-tx-v1`).digest();
  return new Uint8Array(digest);
}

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
  });
}

export function isSecureCookieEnv(): boolean {
  const appUrl = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || '';
  return process.env.NODE_ENV === 'production' && appUrl.startsWith('https://');
}
