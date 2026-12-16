import { NextResponse } from 'next/server';
import { query } from '@overb2b/core';
import { appUrl, hashToken } from '@/lib/access';
import { ensureDbReady, handleApiError } from '@/lib/auth';

export async function GET(req: Request) {
  try {
    await ensureDbReady();
    const token = new URL(req.url).searchParams.get('token') || '';
    const { rowCount } = await query(
      `with link as (
         update account_links set used_at=now() where token_hash=$1 and purpose='verify' and used_at is null
           and expires_at>now() returning user_id
       ) update users u set email_verified_at=coalesce(u.email_verified_at,now()) from link where u.id=link.user_id`,
      [hashToken(token)],
    );
    return NextResponse.redirect(appUrl(rowCount ? '/dashboard' : '/login?verify=expired'), {
      status: 303,
    });
  } catch (e) {
    return handleApiError(e);
  }
}
