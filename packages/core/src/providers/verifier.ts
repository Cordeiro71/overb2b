import { extractDomainFromEmail, lookupMxProvider } from '../email/dns.js';
import type { EmailVerificationResult } from './types.js';

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'tempmail.com',
  '10minutemail.com',
  'yopmail.com',
  'trashmail.com',
  'sharklasers.com',
  'getnada.com',
]);

const ROLE_PREFIXES = new Set([
  'noreply',
  'no-reply',
  'donotreply',
  'mailer-daemon',
  'postmaster',
  'abuse',
]);

export async function verifyWithMillionVerifier(
  email: string,
  apiKey: string,
): Promise<EmailVerificationResult> {
  const url = `https://api.millionverifier.com/api/v3/?api=${encodeURIComponent(apiKey)}&email=${encodeURIComponent(email)}&timeout=10`;
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) {
    throw new Error(`MillionVerifier HTTP ${res.status}`);
  }
  const data = (await res.json()) as { result?: string; subresult?: string };
  const result = (data.result || '').toLowerCase();

  if (result === 'ok') {
    return { email, status: 'valid', provider: 'millionverifier', detail: data.subresult };
  }
  if (result === 'catch_all') {
    return { email, status: 'catch_all', provider: 'millionverifier', detail: data.subresult };
  }
  if (result === 'invalid' || result === 'disposable') {
    return { email, status: 'invalid', provider: 'millionverifier', detail: data.subresult };
  }
  return { email, status: 'risky', provider: 'millionverifier', detail: data.result };
}

export async function verifyWithReoon(
  email: string,
  apiKey: string,
): Promise<EmailVerificationResult> {
  const url = `https://emailverifier.reoon.com/api/v1/verify?email=${encodeURIComponent(email)}&key=${encodeURIComponent(apiKey)}&mode=power`;
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) {
    throw new Error(`Reoon HTTP ${res.status}`);
  }
  const data = (await res.json()) as { status?: string };
  const status = (data.status || '').toLowerCase();

  if (status === 'safe' || status === 'valid') {
    return { email, status: 'valid', provider: 'reoon', detail: status };
  }
  if (status === 'catch_all') {
    return { email, status: 'catch_all', provider: 'reoon', detail: status };
  }
  if (status === 'invalid' || status === 'disposable' || status === 'spamtrap') {
    return { email, status: 'invalid', provider: 'reoon', detail: status };
  }
  return { email, status: 'risky', provider: 'reoon', detail: status };
}

export async function verifyNativeMxSyntax(email: string): Promise<EmailVerificationResult> {
  const clean = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
    return { email: clean, status: 'invalid', provider: 'native_dns', detail: 'invalid_syntax' };
  }

  const [localPart] = clean.split('@');
  const domain = extractDomainFromEmail(clean);

  if (DISPOSABLE_DOMAINS.has(domain)) {
    return { email: clean, status: 'invalid', provider: 'native_dns', detail: 'disposable_domain' };
  }
  if (ROLE_PREFIXES.has(localPart)) {
    return { email: clean, status: 'risky', provider: 'native_dns', detail: 'no_reply_address' };
  }

  const mx = await lookupMxProvider(domain);
  if (!mx.mxHost) {
    return { email: clean, status: 'invalid', provider: 'native_dns', detail: 'no_mx_record' };
  }

  return {
    email: clean,
    status: 'pending',
    provider: 'native_dns',
    detail: `mx:${mx.provider}`,
  };
}

export async function verifyEmailAddress(
  email: string,
  keys: { millionVerifierApiKey?: string; reoonApiKey?: string },
): Promise<EmailVerificationResult> {
  const mvKey = keys.millionVerifierApiKey || process.env.MILLIONVERIFIER_API_KEY;
  if (mvKey) {
    try {
      return await verifyWithMillionVerifier(email, mvKey);
    } catch {
      // Fall through to Reoon or native DNS verification
    }
  }

  const reoonKey = keys.reoonApiKey || process.env.REOON_API_KEY;
  if (reoonKey) {
    try {
      return await verifyWithReoon(email, reoonKey);
    } catch {
      // Fall through to native DNS verification
    }
  }

  return verifyNativeMxSyntax(email);
}
