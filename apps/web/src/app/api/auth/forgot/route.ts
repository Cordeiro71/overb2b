import { z } from 'zod';
import { query } from '@overb2b/core';
import { createAccountLink, limitAccess, sendSystemMail, systemMailReady } from '@/lib/access';
import { ensureDbReady, handleApiError } from '@/lib/auth';

/** The answer is the same for known and unknown addresses. */
export async function POST(req: Request) {
  try {
    await ensureDbReady();
    const parsed = z
      .object({ email: z.string().trim().toLowerCase().email() })
      .safeParse(await req.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: 'Informe um e-mail válido.' }, { status: 400 });
    const { email } = parsed.data;
    const blocked = await limitAccess(req, 'forgot', email);
    if (blocked) return blocked;
    if (!systemMailReady()) return Response.json({ mail: false });
    // Not awaited, so the response time does not reveal who has an account.
    void (async () => {
      const { rows } = await query<{ id: string; name: string }>(
        'select id,name from users where lower(email)=$1 and is_active',
        [email],
      );
      if (rows[0])
        await sendSystemMail(
          email,
          'Redefinir a senha do OverB2B',
          `Olá, ${rows[0].name}!\n\nCrie uma nova senha em até 1 hora:\n${await createAccountLink(rows[0].id, 'reset')}\n\nSe você não pediu, ignore esta mensagem.`,
        );
    })().catch((e) => console.error('[OverB2B] Redefinição de senha:', e));
    return Response.json({ mail: true });
  } catch (e) {
    return handleApiError(e);
  }
}
