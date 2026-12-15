import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { safeReturnPath } from '@overroi/id-sdk';
import { sealTransaction } from '@overroi/id-sdk/oidc';
import { getSession } from '@/lib/auth';
import {
  getOidcSealingKey,
  getOverRoiOidcClient,
  isSecureCookieEnv,
  OIDC_NEXT_COOKIE_NAME,
  OIDC_TX_COOKIE_NAME,
} from '@/lib/overroi-oidc';

export async function GET(req: Request) {
  const oidc = getOverRoiOidcClient();
  if (!oidc) {
    return NextResponse.json(
      { error: 'Entrada via OverRoi ID desabilitada neste ambiente.' },
      { status: 404 },
    );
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

    return NextResponse.redirect(url, { status: 303 });
  } catch (err) {
    console.error('[OverRoi OIDC] Falha ao iniciar login:', err instanceof Error ? err.message : err);
    return NextResponse.redirect(new URL('/login?overroi_error=unavailable', req.url), {
      status: 303,
    });
  }
}
