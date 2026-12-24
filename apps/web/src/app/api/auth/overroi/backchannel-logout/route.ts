import { createRemoteJWKSet, jwtVerify } from 'jose';
import { applyLogout, getPool, getOverRoiConfig, hasOverRoiServerCredentials, query } from '@overb2b/core';
import { ensureDbReady } from '@/lib/auth';

const BACKCHANNEL_EVENT_KEY = 'http://schemas.openid.net/event/backchannel-logout';

let cachedJwksIssuer = '';
let cachedJwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getJwks(issuer: string) {
  if (!cachedJwks || cachedJwksIssuer !== issuer) {
    cachedJwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
    cachedJwksIssuer = issuer;
  }
  return cachedJwks;
}

/**
 * OIDC Back-Channel Logout 1.0 endpoint for OverRoi ID.
 * Validates RS256 signature via JWKS, rejects replayed `jti` tokens, and increments
 * `users.session_version` so all active OverB2B sessions for that `overroi_sub` are revoked immediately.
 */
export async function POST(req: Request) {
  const cfg = getOverRoiConfig();
  if (!cfg.backchannelLogoutEnabled || !hasOverRoiServerCredentials(cfg)) {
    return Response.json({ error: 'Back-channel logout desabilitado.' }, { status: 404 });
  }

  try {
    const contentType = req.headers.get('content-type') || '';
    let logoutToken = '';
    if (contentType.includes('application/x-www-form-urlencoded')) {
      const form = new URLSearchParams(await req.text());
      logoutToken = (form.get('logout_token') || '').trim();
    } else if (contentType.includes('application/json')) {
      const body = (await req.json().catch(() => ({}))) as { logout_token?: string };
      logoutToken = (body.logout_token || '').trim();
    }

    if (!logoutToken) {
      return Response.json(
        { error: 'invalid_request', error_description: 'logout_token ausente.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const { payload } = await jwtVerify(logoutToken, getJwks(cfg.idUrl), {
      issuer: cfg.idUrl,
      audience: cfg.clientId,
      algorithms: ['RS256'],
      clockTolerance: 10,
    });

    const events = payload.events as Record<string, unknown> | undefined;
    const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    const jti = typeof payload.jti === 'string' ? payload.jti.trim() : '';

    if (
      !sub ||
      !jti ||
      !events ||
      typeof events !== 'object' ||
      !(BACKCHANNEL_EVENT_KEY in events) ||
      'nonce' in payload
    ) {
      return Response.json(
        { error: 'invalid_request', error_description: 'logout_token fora do contrato OIDC.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // Enforce one-time `jti` consumption (replay protection)
    const expDate =
      typeof payload.exp === 'number' && Number.isFinite(payload.exp)
        ? new Date(Math.max(payload.exp * 1000, Date.now() + 60_000))
        : new Date(Date.now() + 3600_000);

    let applied: boolean;
    try {
      await ensureDbReady();
      applied = await applyLogout(getPool(), jti, sub, expDate);
    } catch {
      return Response.json(
        { error: 'temporarily_unavailable' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (!applied) {
      return Response.json(
        { error: 'invalid_request', error_description: 'logout_token já utilizado.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // Opportunistic cleanup of expired jtis
    await query(`delete from overroi_logout_jtis where expires_at < now()`).catch(() => {});

    return new Response(null, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    console.warn('[OverRoi Backchannel Logout] Token recusado:', err instanceof Error ? err.message : err);
    return Response.json(
      { error: 'invalid_request', error_description: 'logout_token inválido.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
