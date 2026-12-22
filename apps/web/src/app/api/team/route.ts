import { z } from 'zod';
import { query } from '@overb2b/core';
import { appUrl, createAccountLink, hashToken, newToken, sendSystemMail } from '@/lib/access';
import { handleApiError, requireAdmin } from '@/lib/auth';
import { requireUser, withOrganizationLock } from '@/lib/plan';

const id = z.string().regex(/^[1-9]\d{0,17}$/);
const role = z.enum(['admin', 'member']);
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('invite'), email: z.string().trim().toLowerCase().email(), role }),
  z.object({ action: z.literal('revoke'), id }),
  z.object({ action: z.literal('role'), id, role }),
  z.object({ action: z.literal('active'), id, active: z.boolean() }),
  z.object({ action: z.literal('reset'), id }),
]);
const fail = (error: string, status = 400) => Response.json({ error }, { status });

export async function GET() {
  try {
    const session = await requireAdmin();
    const [members, invites] = await Promise.all([
      query(
        'select id,name,email,role,is_active,last_login_at from users where organization_id=$1 order by is_active desc,name,id',
        [session.organizationId],
      ),
      query(
        'select id,email,role,expires_at,expires_at<now() expired from organization_invites where organization_id=$1 and accepted_at is null order by id desc',
        [session.organizationId],
      ),
    ]);
    return Response.json({ me: session.userId, members: members.rows, invites: invites.rows });
  } catch (e) {
    return handleApiError(e);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireAdmin();
    const parsed = action.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return fail('Confira o e-mail e o perfil de acesso.');
    const d = parsed.data;
    const org = session.organizationId;

    if (d.action === 'invite') {
      if ((await query('select 1 from users where lower(email)=$1', [d.email])).rowCount)
        return fail('Este e-mail já tem conta no OverB2B. Use outro endereço.', 409);
      // A new link for somebody already invited takes no extra place.
      const again = await query(
        'select 1 from organization_invites where organization_id=$1 and lower(email)=$2 and accepted_at is null and expires_at>now()',
        [org, d.email],
      );
      const token = newToken();
      // One at a time, so two invitations cannot take the same last place.
      await withOrganizationLock(org, async (tx) => {
        if (!again.rowCount) await requireUser(org);
        await tx.query(
          'delete from organization_invites where organization_id=$1 and lower(email)=$2 and accepted_at is null',
          [org, d.email],
        );
        await tx.query(
          `insert into organization_invites(organization_id,email,role,token_hash,invited_by,expires_at)
           values($1,$2,$3,$4,$5,now()+interval '7 days')`,
          [org, d.email, d.role, hashToken(token), session.userId],
        );
      });
      const link = appUrl('/invite?token=' + token);
      const { rows } = await query<{ name: string }>('select name from organizations where id=$1', [org]);
      const sent = await sendSystemMail(
        d.email,
        'Convite para ' + rows[0].name + ' no OverB2B',
        `${session.name} convidou você para a organização ${rows[0].name}.\n\nCrie seu acesso em até 7 dias:\n${link}`,
      );
      return Response.json({ link, sent }, { status: 201 });
    }
    if (d.action === 'revoke') {
      const r = await query(
        'delete from organization_invites where id=$1 and organization_id=$2 and accepted_at is null',
        [d.id, org],
      );
      return r.rowCount ? Response.json({ ok: true }) : fail('Convite indisponível.', 404);
    }

    const { rows } = await query<{ role: string; name: string; email: string; is_active: boolean; linked: boolean }>(
      'select role,name,email,is_active,overroi_sub is not null linked from users where id=$1 and organization_id=$2',
      [d.id, org],
    );
    const member = rows[0];
    if (!member) return fail('Pessoa não encontrada.', 404);
    if (member.role === 'owner' && d.id !== session.userId)
      return fail('O acesso do proprietário só pode ser alterado por ele.', 403);

    if (d.action === 'reset') {
      if (!member.is_active) return fail('Reative o acesso antes de redefinir a senha.');
      // The link would open the identity of that person in every OverRoi product.
      if (member.linked && d.id !== session.userId)
        return fail(`${member.name} entra com o OverRoi ID. A senha é trocada pela própria pessoa.`, 409);
      const link = await createAccountLink(d.id, 'reset');
      const sent = await sendSystemMail(
        member.email,
        'Redefinir a senha do OverB2B',
        `Olá, ${member.name}!\n\nCrie uma nova senha em até 1 hora:\n${link}`,
      );
      return Response.json({ link, sent });
    }
    if (d.id === session.userId) return fail('Peça a outro administrador para alterar o seu acesso.');
    if (d.action === 'active' && d.active && !member.is_active) await requireUser(org);
    if (d.action === 'active' && !d.active) {
      const owned = await query<{ name: string }>(
        `select c.name from commercial_profiles p join clients c on c.id=p.client_id
         where p.organization_id=$1 and p.owner_id=$2 and c.status='active' limit 1`,
        [org, d.id],
      );
      if (owned.rowCount)
        return fail(
          `${member.name} é responsável por ${owned.rows[0].name}. Troque o responsável em Preferências antes de desativar.`,
          409,
        );
    }
    // The version ends every open session, so the change applies now.
    await query(
      `update users set role=coalesce($3,role),is_active=coalesce($4,is_active),session_version=session_version+1,
         updated_at=now() where id=$1 and organization_id=$2`,
      [d.id, org, d.action === 'role' ? d.role : null, d.action === 'active' ? d.active : null],
    );
    return Response.json({ ok: true });
  } catch (e) {
    return handleApiError(e);
  }
}
