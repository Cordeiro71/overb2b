import { z } from 'zod';
import {
  getOverRoiConfig,
  hashPassword,
  hasOverRoiServerCredentials,
  query,
  withTransaction,
} from '@overb2b/core';
import { createAccountLink, limitAccess, sendSystemMail, systemMailReady } from '@/lib/access';
import { ensureDbReady, handleApiError, setSessionCookie } from '@/lib/auth';

const registerSchema = z.object({
  organizationName: z.string().min(2, 'Informe o nome da agência/empresa'),
  name: z.string().min(2, 'Informe seu nome'),
  email: z.string().email('E-mail inválido'),
  password: z.string().min(8, 'A senha precisa ter pelo menos 8 caracteres').max(200),
});

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) +
    '-' +
    Math.random().toString(36).slice(2, 6)
  );
}

export async function POST(req: Request) {
  try {
    await ensureDbReady();
    // Plans, limits and payment live in OverRoi ID. An account without it could not use anything.
    const cfg = getOverRoiConfig();
    if (cfg.oidcEnabled && hasOverRoiServerCredentials(cfg))
      return Response.json({ error: 'Crie a sua conta com o OverRoi ID.' }, { status: 403 });
    const body = registerSchema.parse(await req.json());
    const normalizedEmail = body.email.trim().toLowerCase();
    const blocked = await limitAccess(req, 'register', normalizedEmail);
    if (blocked) return blocked;

    const exists = await query(`select id from users where lower(email) = $1`, [normalizedEmail]);
    if (exists.rows.length > 0) {
      return Response.json({ error: 'Este e-mail já está cadastrado.' }, { status: 409 });
    }

    const passwordHash = await hashPassword(body.password);
    const created = await withTransaction(async (tx) => {
      const orgRes = await tx.query<{ id: string; name: string }>(
        `insert into organizations (name, slug, plan, warmup_strategy)
         values ($1, $2, 'agency_starter', 'hybrid')
         returning id, name`,
        [body.organizationName.trim(), slugify(body.organizationName)],
      );
      const org = orgRes.rows[0];

      const userRes = await tx.query<{ id: string; email: string; name: string; role: 'owner' }>(
        `insert into users (organization_id, email, name, password_hash, role)
         values ($1, $2, $3, $4, 'owner')
         returning id, email, name, role`,
        [org.id, normalizedEmail, body.name.trim(), passwordHash],
      );

      // Create an initial default client workspace so the user can start immediately
      await tx.query(
        `insert into clients (organization_id, name, icp_profile, notes)
         values ($1, $2, 'mixed', 'Operação principal da organização')`,
        [org.id, body.organizationName.trim()],
      );

      return { org, user: userRes.rows[0] };
    });

    await setSessionCookie({
      userId: created.user.id,
      organizationId: created.org.id,
      email: created.user.email,
      name: created.user.name,
      role: created.user.role,
      overroiSub: null,
      sessionVersion: 1,
    });

    if (systemMailReady())
      await sendSystemMail(
        created.user.email,
        'Confirme seu e-mail no OverB2B',
        'Olá, ' +
          created.user.name +
          '!\n\nConfirme que este endereço é seu:\n' +
          (await createAccountLink(created.user.id, 'verify')) +
          '\n\nSe você não criou esta conta, ignore esta mensagem.',
      );

    return Response.json(
      {
        user: created.user,
        organization: created.org,
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Dados inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
