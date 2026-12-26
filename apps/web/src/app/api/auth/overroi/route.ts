import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { safeReturnPath } from '@overroi/id-sdk';
import { sealTransaction } from '@overroi/id-sdk/oidc';
import { getOverRoiConfig, hasOverRoiServerCredentials } from '@overb2b/core';
import { getSession } from '@/lib/auth';
import {
  getOidcSealingKey,
  getOverRoiOidcClient,
  isSecureCookieEnv,
  OIDC_INVITE_COOKIE,
  OIDC_LINK_COOKIE_NAME,
  OIDC_NEXT_COOKIE_NAME,
  OIDC_TX_COOKIE_NAME,
} from '@/lib/overroi-oidc';

export async function GET(req: Request) {
  const cfg = getOverRoiConfig();
  if (!cfg.oidcEnabled) {
    return NextResponse.json(
      { error: 'Entrada via OverRoi ID desabilitada neste ambiente.' },
      { status: 404 },
    );
  }

  if (!hasOverRoiServerCredentials(cfg)) {
    return NextResponse.redirect(new URL('/login?overroi_error=not_configured', cfg.appUrl), {
      status: 303,
    });
  }

  const oidc = getOverRoiOidcClient();
  if (!oidc) {
    return NextResponse.redirect(new URL('/login?overroi_error=not_configured', cfg.appUrl), {
      status: 303,
    });
  }

  try {
    const reqUrl = new URL(req.url);
    const nextPath = safeReturnPath(reqUrl.searchParams.get('next'), {
      fallback: '/dashboard',
      blockedPrefixes: ['/login', '/register', '/api/auth'],
    });

    const currentSession = await getSession();
    const { url, transaction } = await oidc.beginLogin({
      localSub: currentSession?.overroiSub ?? null,
    });

    const sealed = await sealTransaction(transaction, getOidcSealingKey());
    const secure = isSecureCookieEnv();
    const store = await cookies();

    // Clear any stale account-link cookie on standard login
    store.delete({ name: OIDC_LINK_COOKIE_NAME, path: '/api/auth/overroi' });
    store.delete(OIDC_INVITE_COOKIE);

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

    const target = new URL(url);
    if (reqUrl.searchParams.get('switch') === '1') {
      target.searchParams.set('prompt', 'select_account');
    }
    return NextResponse.redirect(target, { status: 303 });
  } catch (err) {
    console.error('[OverRoi OIDC] Falha ao iniciar login:', err instanceof Error ? err.message : err);
    return NextResponse.redirect(new URL('/login?overroi_error=unavailable', cfg.appUrl), {
      status: 303,
    });
  }
}
