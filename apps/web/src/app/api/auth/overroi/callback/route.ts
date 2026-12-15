import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { safeReturnPath } from '@overroi/id-sdk';
import { openTransaction, OverRoiOidcError } from '@overroi/id-sdk/oidc';
import {
  checkOverRoiAiAccess,
  getOverRoiConfig,
  hashPassword,
  query,
  withTransaction,
} from '@overb2b/core';
import { ensureDbReady, getSession, setSessionCookie } from '@/lib/auth';
import {
  getOidcSealingKey,
  getOverRoiOidcClient,
  OIDC_NEXT_COOKIE_NAME,
  OIDC_TX_COOKIE_NAME,
} from '@/lib/overroi-oidc';

function slugifyOrg(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return `${base || 'overb2b'}-${randomBytes(3).toString('hex')}`;
}

function redirectToLogin(appUrl: string, reason?: string): NextResponse {
  const target = new URL('/login', appUrl);
  if (reason) target.searchParams.set('overroi_error', reason);
  return NextResponse.redirect(target, { status: 303 });
}

export async function GET(req: Request) {
  const cfg = getOverRoiConfig();
  const oidc = getOverRoiOidcClient();
  if (!oidc) {
    return NextResponse.json(
      { error: 'Entrada via OverRoi ID desabilitada neste ambiente.' },
      { status: 404 },
    );
  }

  const store = await cookies();
  const sealedTx = store.get(OIDC_TX_COOKIE_NAME)?.value;
  const savedNext = store.get(OIDC_NEXT_COOKIE_NAME)?.value;

  // One-time transaction cookies: clear immediately before any exchange
  store.delete({ name: OIDC_TX_COOKIE_NAME, path: '/api/auth/overroi' });
  store.delete({ name: OIDC_NEXT_COOKIE_NAME, path: '/api/auth/overroi' });

  const nextPath = safeReturnPath(savedNext, {
    fallback: '/dashboard',
    blockedPrefixes: ['/login', '/register', '/api/auth'],
  });

  try {
    const transaction = await openTransaction(sealedTx, getOidcSealingKey());
    const currentSession = await getSession();
    const callbackUrl = new URL(req.url);

    const result = await oidc.completeLogin({
      callback: callbackUrl.searchParams,
      transaction,
      localSub: currentSession?.overroiSub ?? null,
    });

    if (result.status === 'cancelled') {
      return redirectToLogin(cfg.appUrl, result.reason || 'cancelled');
    }
    if (result.status === 'silent_unavailable') {
      return redirectToLogin(cfg.appUrl);
    }

    const { identity } = result;
    await ensureDbReady();

    // 1. Primary lookup strictly by immutable OverRoi `sub`
    let userRow: {
      id: string;
      organization_id: string;
      email: string;
      name: string;
      role: 'owner' | 'admin' | 'member';
      is_active: boolean;
      session_version: number;
    } | null = null;

    const bySub = await query<{
      id: string;
      organization_id: string;
      email: string;
      name: string;
      role: 'owner' | 'admin' | 'member';
      is_active: boolean;
      session_version: number;
    }>(
      `select id, organization_id, email, name, role, is_active, session_version
       from users
       where overroi_sub = $1
       limit 1`,
      [identity.sub],
    );

    if (bySub.rows[0]) {
      userRow = bySub.rows[0];
    } else if (identity.email && identity.emailVerified) {
      // 2. Link existing unlinked local account ONLY when email is verified by OverRoi ID
      const normalizedEmail = identity.email.trim().toLowerCase();
      const byEmail = await query<{
        id: string;
        organization_id: string;
        email: string;
        name: string;
        role: 'owner' | 'admin' | 'member';
        is_active: boolean;
        session_version: number;
        overroi_sub: string | null;
      }>(
        `select id, organization_id, email, name, role, is_active, session_version, overroi_sub
         from users
         where lower(email) = $1
         limit 1`,
        [normalizedEmail],
      );

      const candidate = byEmail.rows[0];
      if (candidate) {
        if (candidate.overroi_sub && candidate.overroi_sub !== identity.sub) {
          return redirectToLogin(cfg.appUrl, 'identity_mismatch');
        }
        await withTransaction(async (tx) => {
          await tx.query(
            `update users
             set overroi_sub = $2, overroi_issuer = $3, updated_at = now()
             where id = $1`,
            [candidate.id, identity.sub, identity.issuer],
          );
          if (candidate.role === 'owner') {
            await tx.query(
              `update organizations
               set owner_overroi_sub = coalesce(owner_overroi_sub, $2), updated_at = now()
               where id = $1`,
              [candidate.organization_id, identity.sub],
            );
          }
        });
        userRow = candidate;
      }
    }

    // 3. First-time OverRoi ID login: provision dedicated organization + user (NEVER auto-elevating existing tenants!)
    if (!userRow) {
      const displayEmail =
        identity.email?.trim().toLowerCase() || `${identity.sub.replace(/[^a-z0-9]/gi, '').slice(0, 24)}@id.overroi.local`;
      const displayName = identity.name?.trim() || displayEmail.split('@')[0] || 'Usuário OverRoi';
      const orgName = `${displayName} — OverB2B`;
      const unguessablePassword = randomBytes(32).toString('hex');

      userRow = await withTransaction(async (tx) => {
        const orgRes = await tx.query<{ id: string }>(
          `insert into organizations (name, slug, plan, warmup_strategy, owner_overroi_sub)
           values ($1, $2, 'agency_starter', 'hybrid', $3)
           returning id`,
          [orgName, slugifyOrg(displayName), identity.sub],
        );
        const orgId = orgRes.rows[0].id;

        const uRes = await tx.query<{
          id: string;
          organization_id: string;
          email: string;
          name: string;
          role: 'owner' | 'admin' | 'member';
          is_active: boolean;
          session_version: number;
        }>(
          `insert into users (organization_id, email, name, password_hash, role, overroi_sub, overroi_issuer)
           values ($1, $2, $3, $4, 'owner', $5, $6)
           returning id, organization_id, email, name, role, is_active, session_version`,
          [orgId, displayEmail, displayName, hashPassword(unguessablePassword), identity.sub, identity.issuer],
        );

        await tx.query(
          `insert into clients (organization_id, name, icp_profile, payer_overroi_sub, notes)
           values ($1, $2, 'mixed', $3, 'Espaço principal criado via OverRoi ID')`,
          [orgId, displayName, identity.sub],
        );

        return uRes.rows[0];
      });
    }

    if (!userRow.is_active) {
      return redirectToLogin(cfg.appUrl, 'account_blocked');
    }

    await query(`update users set last_login_at = now() where id = $1`, [userRow.id]);

    // Sync organization account_status in the background (best-effort) when entitlements are on
    if (cfg.entitlementsEnabled) {
      await checkOverRoiAiAccess(identity.sub, userRow.organization_id).catch(() => {});
    }

    await setSessionCookie({
      userId: userRow.id,
      organizationId: userRow.organization_id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role,
      overroiSub: identity.sub,
      sessionVersion: userRow.session_version,
    });

    return NextResponse.redirect(new URL(nextPath, cfg.appUrl), { status: 303 });
  } catch (err) {
    if (err instanceof OverRoiOidcError) {
      console.warn(`[OverRoi OIDC] Callback recusado: ${err.code}`);
      return redirectToLogin(cfg.appUrl, err.code);
    }
    console.error('[OverRoi OIDC] Erro inesperado no callback:', err instanceof Error ? err.message : err);
    return redirectToLogin(cfg.appUrl, 'unavailable');
  }
}
