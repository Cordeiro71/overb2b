import { cookies } from 'next/headers';
import { ZodError } from 'zod';
import {
  query,
  runMigrations,
  signSessionToken,
  SsrfBlockedError,
  verifySessionToken,
  type AiCallContext,
  type SessionPayload,
} from '@overb2b/core';

export const SESSION_COOKIE_NAME = 'overb2b_session';

let migrationsPromise: Promise<string[]> | null = null;

export async function ensureDbReady(): Promise<void> {
  if (!migrationsPromise) {
    migrationsPromise = runMigrations().catch((err) => {
      migrationsPromise = null;
      throw err;
    });
  }
  await migrationsPromise;
}

export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

/**
 * Verifies the signed session cookie AND validates against Postgres that the user is active
 * and `session_version` matches (ensuring OverRoi ID back-channel logout takes effect immediately).
 */
export async function getVerifiedSession(): Promise<SessionPayload | null> {
  const session = await getSession();
  if (!session) return null;

  await ensureDbReady();
  const res = await query<{
    is_active: boolean;
    session_version: number;
    overroi_sub: string | null;
    role: 'owner' | 'admin' | 'member';
  }>(
    `select is_active, session_version, overroi_sub, role
     from users
     where id = $1 and organization_id = $2
     limit 1`,
    [session.userId, session.organizationId],
  );
  const row = res.rows[0];
  if (!row || !row.is_active) {
    return null;
  }

  const tokenVersion = session.sessionVersion ?? 1;
  if (row.session_version !== tokenVersion) {
    return null;
  }

  return {
    ...session,
    role: row.role,
    overroiSub: row.overroi_sub,
    sessionVersion: row.session_version,
  };
}

/** An error whose message was written for the person using the app. */
export class HttpError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export async function requireSession(): Promise<SessionPayload> {
  const session = await getVerifiedSession();
  if (!session) {
    throw new Error('UNAUTHORIZED');
  }
  return session;
}

/** Structure, credentials, spending and sending belong to administrators. Members work the conversations. */
export async function requireAdmin(): Promise<SessionPayload> {
  const session = await requireSession();
  if (session.role === 'member') throw new HttpError('Esta ação exige acesso de administrador.', 403);
  return session;
}

/**
 * Resolves the OverRoi ID payer wallet (`payerSub`) and human operator (`actorSub`) for AI calls
 * triggered from web routes (Unibox triage/draft and Visual Automation Copywriter).
 */
export async function resolveAiCallContext(
  session: SessionPayload,
  clientId?: string | null,
): Promise<AiCallContext> {
  let payerSub: string | null = session.overroiSub ?? null;

  if (clientId) {
    const res = await query<{ payer_overroi_sub: string | null; owner_overroi_sub: string | null }>(
      `select c.payer_overroi_sub, o.owner_overroi_sub
       from clients c
       join organizations o on o.id = c.organization_id
       where c.id = $1 and c.organization_id = $2
       limit 1`,
      [clientId, session.organizationId],
    );
    const row = res.rows[0];
    payerSub = row?.payer_overroi_sub || row?.owner_overroi_sub || payerSub;
  } else {
    const res = await query<{ owner_overroi_sub: string | null }>(
      `select owner_overroi_sub from organizations where id = $1 limit 1`,
      [session.organizationId],
    );
    payerSub = res.rows[0]?.owner_overroi_sub || payerSub;
  }

  return {
    organizationId: session.organizationId,
    clientId: clientId ?? null,
    payerSub,
    actorSub: session.overroiSub ?? null,
  };
}

export async function setSessionCookie(payload: Omit<SessionPayload, 'exp'>): Promise<void> {
  const token = signSessionToken({
    ...payload,
    sessionVersion: payload.sessionVersion ?? 1,
  });
  const appUrl = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || '';
  const store = await cookies();
  store.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' && appUrl.startsWith('https://'),
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE_NAME);
}

export function handleApiError(err: unknown): Response {
  if (err instanceof Error && err.message === 'UNAUTHORIZED') {
    return Response.json({ error: 'Sessão expirada ou não autenticada.' }, { status: 401 });
  }
  // The person sees which field to fix. Messages the library writes by itself are in English.
  if (err instanceof ZodError) {
    const message = err.errors[0]?.message || '';
    return Response.json(
      { error: /^(?:Required|Invalid|Expected|String|Number|Array|Too|Unrecognized)\b/.test(message) || !message ? 'Confira os campos informados.' : message },
      { status: 400 },
    );
  }
  if (err instanceof SyntaxError) return Response.json({ error: 'Requisição inválida.' }, { status: 400 });
  if (err instanceof SsrfBlockedError) return Response.json({ error: err.message }, { status: 400 });
  if (err instanceof HttpError) return Response.json({ error: err.message }, { status: err.status });
  // Identifiers arrive as text. Postgres rejects the malformed ones.
  const code = (err as { code?: string } | null)?.code;
  if (code === '22P02' || code === '22003' || code === '22021')
    return Response.json({ error: 'Identificador inválido.' }, { status: 400 });
  console.error('[OverB2B API Error]', err);
  // Database and provider messages stay in the log.
  return Response.json({ error: 'Não foi possível concluir. Tente novamente.' }, { status: 500 });
}
