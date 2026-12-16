import { createHash, randomBytes } from 'node:crypto';
import nodemailer from 'nodemailer';
import { query } from '@overb2b/core';

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

export function appUrl(path: string) {
  const base = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  return new URL(path, base).toString();
}

function clientIp(req: Request) {
  // The proxy appends the address it saw. Anything before it was sent by the caller.
  const forwarded = req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim();
  return req.headers.get('cf-connecting-ip') || forwarded || 'local';
}

/** Counts one attempt and reports whether the window is still open. */
async function allow(key: string, limit: number, minutes: number): Promise<boolean> {
  const { rows } = await query<{ attempts: number }>(
    `insert into auth_attempts as a (key) values ($1) on conflict (key) do update set
       attempts=case when a.since_at<now()-$2*interval '1 minute' then 1 else a.attempts+1 end,
       since_at=case when a.since_at<now()-$2*interval '1 minute' then now() else a.since_at end
     returning attempts`,
    [hashToken(key), minutes],
  );
  return rows[0].attempts <= limit;
}

/**
 * Limits by address plus account, by account and by address. The first stops guessing without letting
 * a stranger lock somebody out, the others stop distributed and bulk attempts.
 */
export async function limitAccess(req: Request, action: string, account = ''): Promise<Response | null> {
  const ip = clientIp(req);
  const email = account.trim().toLowerCase();
  const checks = [allow([action, ip].join('|'), 60, 15)];
  if (email)
    checks.push(
      allow([action, ip, email].join('|'), 8, 15),
      allow([action, '*', email].join('|'), 40, 60),
    );
  const results = await Promise.all(checks);
  if (Math.random() < 0.01)
    void query("delete from auth_attempts where since_at<now()-interval '1 day'").catch(() => {});
  return results.every(Boolean)
    ? null
    : Response.json(
        { error: 'Muitas tentativas. Aguarde 15 minutos e tente de novo.' },
        { status: 429, headers: { 'Retry-After': '900' } },
      );
}

export async function clearAttempts(req: Request, action: string, account: string) {
  await query('delete from auth_attempts where key=$1', [
    hashToken([action, clientIp(req), account.trim().toLowerCase()].join('|')),
  ]);
}

export const systemMailReady = () =>
  Boolean(process.env.SYSTEM_SMTP_HOST && process.env.SYSTEM_MAIL_FROM);

/** Account messages use their own sender. Prospecting mailboxes never carry access links. */
export async function sendSystemMail(to: string, subject: string, text: string): Promise<boolean> {
  if (!systemMailReady()) return false;
  const port = Number(process.env.SYSTEM_SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({
    host: process.env.SYSTEM_SMTP_HOST,
    port,
    secure: port === 465,
    auth: process.env.SYSTEM_SMTP_USER
      ? { user: process.env.SYSTEM_SMTP_USER, pass: process.env.SYSTEM_SMTP_PASSWORD }
      : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  try {
    await transporter.sendMail({ from: process.env.SYSTEM_MAIL_FROM, to, subject, text });
    return true;
  } catch (error) {
    console.error(
      '[OverB2B] E-mail do sistema não enviado:',
      error instanceof Error ? error.message : error,
    );
    return false;
  } finally {
    transporter.close();
  }
}

export async function createAccountLink(userId: string, purpose: 'reset' | 'verify') {
  const token = newToken();
  await query('delete from account_links where user_id=$1 and purpose=$2 and used_at is null', [
    userId,
    purpose,
  ]);
  await query(
    `insert into account_links(token_hash,user_id,purpose,expires_at)
     values($1,$2,$3,now()+case when $3='reset' then interval '1 hour' else interval '7 days' end)`,
    [hashToken(token), userId, purpose],
  );
  return purpose === 'reset'
    ? appUrl('/reset?token=' + token)
    : appUrl('/api/auth/verify?token=' + token);
}

/** Settings that ship as examples. Anyone who reads the repository knows them. */
export function insecureDefaults(): string[] {
  if (process.env.NODE_ENV !== 'production') return [];
  const issues: string[] = [];
  const secret = process.env.APP_SECRET || '';
  if (secret.length < 24 || secret.startsWith('troque-por')) issues.push('APP_SECRET');
  const key = process.env.CREDENTIALS_ENCRYPTION_KEY || '';
  if (!key || key.startsWith('0123456789abcdef0123456789abcdef'))
    issues.push('CREDENTIALS_ENCRYPTION_KEY');
  return issues;
}
