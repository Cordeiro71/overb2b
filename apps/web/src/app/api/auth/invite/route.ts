import { z } from 'zod';
import { hashPassword, query, withTransaction } from '@overb2b/core';
import { hashToken, limitAccess } from '@/lib/access';
import { ensureDbReady, handleApiError, HttpError, setSessionCookie } from '@/lib/auth';

const gone = () =>
  Response.json({ error: 'Este convite expirou ou foi cancelado. Peça um novo.' }, { status: 410 });

export async function GET(req: Request) {
  try {
    await ensureDbReady();
    const blocked = await limitAccess(req, 'invite');
    if (blocked) return blocked;
    const { rows } = await query(
      `select i.email,o.name organization from organization_invites i join organizations o on o.id=i.organization_id
       where i.token_hash=$1 and i.accepted_at is null and i.expires_at>now()`,
      [hashToken(new URL(req.url).searchParams.get('token') || '')],
    );
    return rows[0] ? Response.json(rows[0], { headers: { 'Cache-Control': 'no-store' } }) : gone();
  } catch (e) {
    return handleApiError(e);
  }
}

const schema = z.object({
  token: z.string().min(20).max(200),
  name: z.string().trim().min(2).max(120),
  password: z.string().min(8).max(200),
});
export async function POST(req: Request) {
  try {
    await ensureDbReady();
    const blocked = await limitAccess(req, 'invite');
    if (blocked) return blocked;
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success)
      return Response.json(
        { error: 'Informe seu nome e uma senha de pelo menos 8 caracteres.' },
        { status: 400 },
      );
    const { token, name, password } = parsed.data;
    const hash = await hashPassword(password);
    const user = await withTransaction(async (tx) => {
      const invite = await tx.query(
        `update organization_invites set accepted_at=now()
         where token_hash=$1 and accepted_at is null and expires_at>now() returning organization_id,email,role`,
        [hashToken(token)],
      );
      const i = invite.rows[0];
      if (!i) return null;
      const added = await tx.query(
        `insert into users(organization_id,email,name,password_hash,role,last_login_at)
         values($1,$2,$3,$4,$5,now()) on conflict do nothing returning *`,
        [i.organization_id, i.email.toLowerCase(), name, hash, i.role],
      );
      // Undoes the acceptance too, so the invitation is not lost.
      if (!added.rowCount)
        throw new HttpError('Este e-mail já tem conta no OverB2B. Entre com ela ou peça o convite em outro endereço.', 409);
      return added.rows[0];
    });
    if (!user) return gone();
    await setSessionCookie({
      userId: user.id,
      organizationId: user.organization_id,
      email: user.email,
      name: user.name,
      role: user.role,
      overroiSub: null,
      sessionVersion: user.session_version,
    });
    return Response.json({ ok: true }, { status: 201 });
  } catch (e) {
    return handleApiError(e);
  }
}
