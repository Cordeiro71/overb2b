import { query } from '@overb2b/core';
import { getVerifiedSession, ensureDbReady } from '@/lib/auth';

export async function GET() {
  try {
    await ensureDbReady();
    const session = await getVerifiedSession();
    if (!session) {
      return Response.json({ user: null }, { status: 401 });
    }

    const orgRes = await query<{ id: string; name: string; plan: string; warmup_strategy: string }>(
      `select id, name, plan, warmup_strategy from organizations where id = $1`,
      [session.organizationId],
    );

    return Response.json({
      user: {
        ...session,
        organization: orgRes.rows[0] || null,
      },
    });
  } catch {
    return Response.json({ user: null }, { status: 401 });
  }
}
