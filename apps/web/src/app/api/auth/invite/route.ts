import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { hashPassword, query, withTransaction } from '@overb2b/core';
import { hashToken, limitAccess } from '@/lib/access';
import { ensureDbReady, getSession, handleApiError, HttpError, setSessionCookie } from '@/lib/auth';
import { forgetInvite, readInvite } from '@/lib/invite-id';

const expired = 'Este convite expirou ou foi cancelado. Peça um novo convite à equipe.';
const retry = 'A confirmação do OverRoi ID expirou. Entre novamente.';
const conflict = 'Esta conta já pertence a uma organização. Peça à equipe um convite para outro e-mail.';
const mismatch = 'Este convite é para outra conta.';

export async function GET(req: Request) {
  try {
    await ensureDbReady();
    const blocked = await limitAccess(req, 'invite');
    if (blocked) return blocked;
    const params = new URL(req.url).searchParams;
    const viaId = params.get('via') === 'id';
    const identity = viaId ? await readInvite() : null;
    if (viaId && !identity) throw new HttpError(retry, 401);
    const { rows } = await query(
      `select i.id,i.email,i.role,o.name organization from organization_invites i
       join organizations o on o.id=i.organization_id
       where i.accepted_at is null and i.expires_at>now() and
         ${identity ? 'lower(i.email)=$1 and ($2::bigint is null or i.id=$2)' : 'i.token_hash=$1'}
       order by o.name,i.id`,
      identity ? [identity.email, identity.inviteId] : [hashToken(params.get('token') || '')],
    );
    if (!rows.length) throw new HttpError(expired, 410);
    const current = await getSession();
    if (current && current.email.toLowerCase() !== rows[0].email.toLowerCase()) throw new HttpError(mismatch, 403);
    return Response.json(identity ? { invitations: rows, nonce: identity.nonce } : rows[0], {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (e) {
    return handleApiError(e);
  }
}

const schema = z.union([
  z.object({ id: z.string().regex(/^\d{1,19}$/), nonce: z.string().uuid() }).strict(),
  z.object({
    token: z.string().min(20).max(200),
    name: z.string().trim().min(2).max(120),
    password: z.string().min(8).max(200),
  }).strict(),
]);

export async function POST(req: Request) {
  try {
    await ensureDbReady();
    const blocked = await limitAccess(req, 'invite');
    if (blocked) return blocked;
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError('Confira o convite, seu nome e a senha de pelo menos 8 caracteres.');
    const data = parsed.data;
    const identity = 'id' in data ? await readInvite() : null;
    if ('id' in data) {
      if (!identity || identity.nonce !== data.nonce) throw new HttpError(retry, 401);
      if (identity.inviteId && identity.inviteId !== data.id) throw new HttpError(mismatch, 403);
    }
    const current = await getSession();
    const hash = await hashPassword('password' in data ? data.password : randomBytes(32).toString('hex'));
    const user = await withTransaction(async (tx) => {
      const { rows: [i] } = await tx.query(
        `select id,organization_id,lower(email) email,role from organization_invites
         where ${'id' in data ? 'id=$1 and lower(email)=$2' : 'token_hash=$1'}
           and accepted_at is null and expires_at>now() for update`,
        'id' in data ? [data.id, identity?.email] : [hashToken(data.token)],
      );
      if (!i) throw new HttpError(expired, 410);
      if (current && current.email.toLowerCase() !== i.email) throw new HttpError(mismatch, 403);
      const { rows: [added] } = await tx.query(
        `insert into users(organization_id,email,name,password_hash,role,last_login_at,
                           overroi_sub,overroi_issuer,email_verified_at)
         values($1,$2,$3,$4,$5,now(),$6,$7,case when $6::text is not null then now() end)
         on conflict do nothing returning id,organization_id,email,name,role,overroi_sub,session_version`,
        [i.organization_id, i.email, 'name' in data ? data.name : identity?.name, hash, i.role,
          identity?.sub ?? null, identity?.issuer ?? null],
      );
      if (!added) throw new HttpError(conflict, 409);
      await tx.query('update organization_invites set accepted_at=now() where id=$1', [i.id]);
      return added;
    });
    await setSessionCookie({
      userId: user.id,
      organizationId: user.organization_id,
      email: user.email,
      name: user.name,
      role: user.role,
      overroiSub: user.overroi_sub,
      sessionVersion: user.session_version,
    });
    await forgetInvite();
    return Response.json({ ok: true }, { status: 201 });
  } catch (e) {
    return handleApiError(e);
  }
}
