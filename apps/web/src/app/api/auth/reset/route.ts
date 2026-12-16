import { z } from 'zod';
import { hashPassword, withTransaction } from '@overb2b/core';
import { hashToken, limitAccess } from '@/lib/access';
import { ensureDbReady, handleApiError } from '@/lib/auth';

const schema = z.object({ token: z.string().min(20).max(200), password: z.string().min(8).max(200) });
export async function POST(req: Request) {
  try {
    await ensureDbReady();
    const blocked = await limitAccess(req, 'reset');
    if (blocked) return blocked;
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success)
      return Response.json({ error: 'Use uma senha de pelo menos 8 caracteres.' }, { status: 400 });
    const password = await hashPassword(parsed.data.password);
    const done = await withTransaction(async (tx) => {
      const link = await tx.query<{ user_id: string }>(
        `update account_links l set used_at=now() from users u
         where l.token_hash=$1 and l.purpose='reset' and l.used_at is null and l.expires_at>now()
           and u.id=l.user_id and u.is_active returning l.user_id`,
        [hashToken(parsed.data.token)],
      );
      if (!link.rowCount) return false;
      await tx.query(
        'update users set password_hash=$2,session_version=session_version+1,updated_at=now() where id=$1',
        [link.rows[0].user_id, password],
      );
      return true;
    });
    return done
      ? Response.json({ ok: true })
      : Response.json({ error: 'Este link expirou ou já foi usado. Peça um novo.' }, { status: 410 });
  } catch (e) {
    return handleApiError(e);
  }
}
