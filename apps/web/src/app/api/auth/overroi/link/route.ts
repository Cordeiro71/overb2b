import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { safeReturnPath } from '@overroi/id-sdk';
import { sealTransaction } from '@overroi/id-sdk/oidc';
import { getOverRoiConfig, hasOverRoiServerCredentials } from '@overb2b/core';
import { getVerifiedSession } from '@/lib/auth';
import {
  getOidcSealingKey,
  getOverRoiOidcClient,
  isSecureCookieEnv,
  OIDC_LINK_COOKIE_NAME,
  OIDC_NEXT_COOKIE_NAME,
  OIDC_TX_COOKIE_NAME,
  sealLinkIntent,
} from '@/lib/overroi-oidc';

/**
 * Initiates an authenticated OverRoi ID OIDC round-trip to explicitly link the currently
 * signed-in local OverB2B user to their OverRoi ID `sub` (REGRAS-ACESSO-ID.md R1: never by e-mail alone).
 */
export async function GET(req: Request) {
  const cfg = getOverRoiConfig();
  if (!cfg.oidcEnabled) {
    return NextResponse.redirect(new URL('/settings?overroi_error=disabled', cfg.appUrl), {
      status: 303,
    });
  }

  const session = await getVerifiedSession();
  if (!session) {
    return NextResponse.redirect(new URL('/login?next=/settings', cfg.appUrl), { status: 303 });
  }

  if (!hasOverRoiServerCredentials(cfg)) {
    return NextResponse.redirect(new URL('/settings?overroi_error=not_configured', cfg.appUrl), {
      status: 303,
    });
  }

  const oidc = getOverRoiOidcClient();
  if (!oidc) {
    return NextResponse.redirect(new URL('/settings?overroi_error=not_configured', cfg.appUrl), {
      status: 303,
    });
  }

  try {
    const reqUrl = new URL(req.url);
    const nextPath = safeReturnPath(reqUrl.searchParams.get('next'), {
      fallback: '/settings',
      blockedPrefixes: ['/login', '/register', '/api/auth'],
    });

    const { url, transaction } = await oidc.beginLogin({
      localSub: session.overroiSub ?? null,
    });

    const sealed = await sealTransaction(transaction, getOidcSealingKey());
    const linkToken = sealLinkIntent(session.userId, session.organizationId);
    const secure = isSecureCookieEnv();
    const store = await cookies();

    store.set(OIDC_TX_COOKIE_NAME, sealed, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/api/auth/overroi',
      maxAge: 600,
    });
    store.set(OIDC_NEXT_COOKIE_NAME, nextPath, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/api/auth/overroi',
      maxAge: 600,
    });
    store.set(OIDC_LINK_COOKIE_NAME, linkToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/api/auth/overroi',
      maxAge: 600,
    });

    return NextResponse.redirect(url, { status: 303 });
  } catch (err) {
    console.error('[OverRoi OIDC Link] Falha ao iniciar vínculo:', err instanceof Error ? err.message : err);
    return NextResponse.redirect(new URL('/settings?overroi_error=unavailable', cfg.appUrl), {
      status: 303,
    });
  }
}
