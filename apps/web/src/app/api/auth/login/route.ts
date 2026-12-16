import { z } from 'zod';
import { query, verifyPassword } from '@overb2b/core';
import { clearAttempts, limitAccess } from '@/lib/access';
import { ensureDbReady, handleApiError, setSessionCookie } from '@/lib/auth';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(200),
});

export async function POST(req: Request) {
  try {
    await ensureDbReady();
    const body = loginSchema.parse(await req.json());
    const email = body.email.trim().toLowerCase();
    const blocked = await limitAccess(req, 'login', email);
    if (blocked) return blocked;

    const res = await query<{
      id: string;
      organization_id: string;
      email: string;
      name: string;
      password_hash: string;
      role: 'owner' | 'admin' | 'member';
      is_active: boolean;
      overroi_sub: string | null;
      session_version: number;
      org_name: string;
    }>(
      `select u.id, u.organization_id, u.email, u.name, u.password_hash, u.role, u.is_active,
              u.overroi_sub, u.session_version, o.name as org_name
       from users u
       join organizations o on o.id = u.organization_id
       where lower(u.email) = $1
       limit 1`,
      [email],
    );

    const user = res.rows[0];
    const valid = await verifyPassword(body.password, user?.password_hash);
    if (!valid || !user?.is_active) {
      return Response.json({ error: 'E-mail ou senha inválidos.' }, { status: 401 });
    }
    await clearAttempts(req, 'login', email);

    await query(`update users set last_login_at = now() where id = $1`, [user.id]);

    await setSessionCookie({
      userId: user.id,
      organizationId: user.organization_id,
      email: user.email,
      name: user.name,
      role: user.role,
      overroiSub: user.overroi_sub,
      sessionVersion: user.session_version,
    });

    return Response.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        organizationId: user.organization_id,
        organizationName: user.org_name,
      },
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: 'Credenciais inválidas.' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
