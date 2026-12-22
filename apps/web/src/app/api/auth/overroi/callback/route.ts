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
import { ensureDbReady, getVerifiedSession, setSessionCookie } from '@/lib/auth';
import {
  getOidcSealingKey,
  getOverRoiOidcClient,
  OIDC_LINK_COOKIE_NAME,
  OIDC_NEXT_COOKIE_NAME,
  OIDC_TX_COOKIE_NAME,
  openLinkIntent,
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

function redirectWithError(appUrl: string, path: string, reason?: string): NextResponse {
  const target = new URL(path, appUrl);
  if (reason) target.searchParams.set('overroi_error', reason);
  return NextResponse.redirect(target, { status: 303 });
}

export async function GET(req: Request) {
  const cfg = getOverRoiConfig();
  const oidc = getOverRoiOidcClient();
  if (!oidc) {
    return redirectWithError(cfg.appUrl, '/login', cfg.oidcEnabled ? 'not_configured' : 'disabled');
  }

  const store = await cookies();
  const sealedTx = store.get(OIDC_TX_COOKIE_NAME)?.value;
  const savedNext = store.get(OIDC_NEXT_COOKIE_NAME)?.value;
  const rawLinkIntent = store.get(OIDC_LINK_COOKIE_NAME)?.value;

  // One-time transaction cookies: clear immediately before any exchange
  store.delete({ name: OIDC_TX_COOKIE_NAME, path: '/api/auth/overroi' });
  store.delete({ name: OIDC_NEXT_COOKIE_NAME, path: '/api/auth/overroi' });
  store.delete({ name: OIDC_LINK_COOKIE_NAME, path: '/api/auth/overroi' });

  const linkIntent = openLinkIntent(rawLinkIntent);
  const errorBasePath = linkIntent ? '/settings' : '/login';
  const nextPath = safeReturnPath(savedNext, {
    fallback: linkIntent ? '/settings' : '/dashboard',
    blockedPrefixes: ['/login', '/register', '/api/auth'],
  });

  try {
    const transaction = await openTransaction(sealedTx, getOidcSealingKey());
    // A revoked session left in the browser must not block another person.
    const currentSession = await getVerifiedSession();
    const callbackUrl = new URL(req.url);

    const result = await oidc.completeLogin({
      callback: callbackUrl.searchParams,
      transaction,
      localSub: currentSession?.overroiSub ?? null,
    });

    if (result.status === 'cancelled') {
      return redirectWithError(cfg.appUrl, errorBasePath, result.reason || 'cancelled');
    }
    if (result.status === 'silent_unavailable') {
      return NextResponse.redirect(new URL(errorBasePath, cfg.appUrl), { status: 303 });
    }

    const { identity } = result;
    await ensureDbReady();

    // Explicit authenticated account-linking mode (/api/auth/overroi/link)
    if (linkIntent) {
      const verified = await getVerifiedSession();
      if (!verified || verified.userId !== linkIntent.userId) {
        return redirectWithError(cfg.appUrl, '/login', 'invalid_callback');
      }

      const existingSub = await query<{ id: string }>(
        `select id from users where overroi_sub = $1 limit 1`,
        [identity.sub],
      );
      if (existingSub.rows[0] && existingSub.rows[0].id !== verified.userId) {
        return redirectWithError(cfg.appUrl, '/settings', 'identity_mismatch');
      }

      await withTransaction(async (tx) => {
        await tx.query(
          `update users
           set overroi_sub = $2, overroi_issuer = $3, updated_at = now()
           where id = $1`,
          [verified.userId, identity.sub, identity.issuer],
        );
        await tx.query('delete from account_links where user_id = $1 and used_at is null', [verified.userId]);
        if (verified.role === 'owner') {
          await tx.query(
            `update organizations
             set owner_overroi_sub = coalesce(owner_overroi_sub, $2), plan_checked_at = null, updated_at = now()
             where id = $1`,
            [verified.organizationId, identity.sub],
          );
        }
      });

      await setSessionCookie({
        userId: verified.userId,
        organizationId: verified.organizationId,
        email: verified.email,
        name: verified.name,
        role: verified.role,
        overroiSub: identity.sub,
        sessionVersion: verified.sessionVersion ?? 1,
      });

      const okUrl = new URL(nextPath, cfg.appUrl);
      okUrl.searchParams.set('overroi_linked', '1');
      return NextResponse.redirect(okUrl, { status: 303 });
    }

    // Standard login / first-time OverRoi ID onboarding
    let userRow: {
      id: string;
      organization_id: string;
      email: string;
      name: string;
      role: 'owner' | 'admin' | 'member';
      is_active: boolean;
      session_version: number;
    } | null = null;

    // 1. Primary lookup strictly by immutable OverRoi `sub`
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
        email_verified_at: Date | null;
      }>(
        `select id, organization_id, email, name, role, is_active, session_version, overroi_sub, email_verified_at
         from users
         where lower(email) = $1
         limit 1`,
        [normalizedEmail],
      );

      const candidate = byEmail.rows[0];
      if (candidate) {
        if (candidate.overroi_sub && candidate.overroi_sub !== identity.sub) {
          return redirectWithError(cfg.appUrl, '/login', 'identity_mismatch');
        }
        // Whoever created this account never proved the address. OverRoi ID just did for this person,
        // so any earlier password and open session stop working.
        const unproven = candidate.email_verified_at
          ? null
          : await hashPassword(randomBytes(32).toString('hex'));
        await withTransaction(async (tx) => {
          const linked = await tx.query<{ session_version: number }>(
            `update users
             set overroi_sub = $2, overroi_issuer = $3, password_hash = coalesce($4, password_hash),
                 session_version = session_version + case when $4::text is null then 0 else 1 end,
                 email_verified_at = coalesce(email_verified_at, now()), updated_at = now()
             where id = $1 returning session_version`,
            [candidate.id, identity.sub, identity.issuer, unproven],
          );
          candidate.session_version = linked.rows[0].session_version;
          await tx.query('delete from account_links where user_id = $1 and used_at is null', [candidate.id]);
          if (candidate.role === 'owner') {
            await tx.query(
              `update organizations
               set owner_overroi_sub = coalesce(owner_overroi_sub, $2), plan_checked_at = null, updated_at = now()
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
        identity.email?.trim().toLowerCase() ||
        `${identity.sub.replace(/[^a-z0-9]/gi, '').slice(0, 24)}@id.overroi.local`;
      const displayName = identity.name?.trim() || displayEmail.split('@')[0] || 'Usuário OverRoi';
      const orgName = `${displayName} — OverB2B`;
      const passwordHash = await hashPassword(randomBytes(32).toString('hex'));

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
          `insert into users (organization_id, email, name, password_hash, role, overroi_sub, overroi_issuer, email_verified_at)
           values ($1, $2, $3, $4, 'owner', $5, $6, case when $7::boolean then now() end)
           returning id, organization_id, email, name, role, is_active, session_version`,
          [
            orgId,
            displayEmail,
            displayName,
            passwordHash,
            identity.sub,
            identity.issuer,
            Boolean(identity.email && identity.emailVerified),
          ],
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
      return redirectWithError(cfg.appUrl, '/login', 'account_blocked');
    }

    await query(`update users set last_login_at = now() where id = $1`, [userRow.id]);

    // Sync organization account_status best-effort when entitlements are enabled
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
      return redirectWithError(cfg.appUrl, errorBasePath, err.code);
    }
    console.error(
      '[OverRoi OIDC] Erro inesperado no callback:',
      err instanceof Error ? err.message : err,
    );
    return redirectWithError(cfg.appUrl, errorBasePath, 'unavailable');
  }
}
