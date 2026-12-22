import { extractDomainFromEmail, lookupMxProvider } from '../email/dns.js';
import { isEmailAddress } from '../email/csv.js';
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
  const data = (await res.json()) as { result?: string; subresult?: string; error?: string };
  const result = (data.result || '').toLowerCase();
  // A wrong key or an empty balance also answers 200. It says nothing about the address.
  if (!result || result === 'error') throw new Error(`MillionVerifier: ${data.error || 'sem resultado'}`);

  if (result === 'ok') {
    return { email, status: 'valid', provider: 'millionverifier', detail: data.subresult };
  }
  if (result === 'catch_all') {
    return { email, status: 'catch_all', provider: 'millionverifier', detail: data.subresult };
  }
  if (result === 'invalid' || result === 'disposable') {
    return { email, status: 'invalid', provider: 'millionverifier', detail: data.subresult };
  }
  // No verdict: not charged, and the contact stays pending for another try.
  if (result === 'unknown') throw new Error('MillionVerifier: sem veredito');
  return { email, status: 'risky', provider: 'millionverifier', detail: data.result };
}

export async function verifyWithReoon(email: string, apiKey: string): Promise<EmailVerificationResult> {
  const url = `https://emailverifier.reoon.com/api/v1/verify?email=${encodeURIComponent(email)}&key=${encodeURIComponent(apiKey)}&mode=power`;
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) {
    throw new Error(`Reoon HTTP ${res.status}`);
  }
  const data = (await res.json()) as { status?: string; reason?: string };
  const status = (data.status || '').toLowerCase();
  if (!status || status === 'error') throw new Error(`Reoon: ${data.reason || 'sem resultado'}`);

  if (status === 'safe' || status === 'valid') {
    return { email, status: 'valid', provider: 'reoon', detail: status };
  }
  if (status === 'catch_all') {
    return { email, status: 'catch_all', provider: 'reoon', detail: status };
  }
  if (status === 'invalid' || status === 'disposable' || status === 'spamtrap') {
    return { email, status: 'invalid', provider: 'reoon', detail: status };
  }
  if (status === 'unknown') throw new Error('Reoon: sem veredito');
  return { email, status: 'risky', provider: 'reoon', detail: status };
}

export async function verifyNativeMxSyntax(email: string): Promise<EmailVerificationResult> {
  const clean = email.trim().toLowerCase();
  if (!isEmailAddress(clean)) {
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
  if (mx.failed) {
    return { email: clean, status: 'pending', provider: 'native_dns', detail: 'dns_unavailable' };
  }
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

/** Remaining credits, or null when the provider does not inform them. Throws when the key is refused. */
export async function verifierCredits(
  provider: 'millionverifier' | 'reoon',
  apiKey: string,
): Promise<number | null> {
  const key = encodeURIComponent(apiKey);
  const res = await fetch(
    provider === 'millionverifier'
      ? `https://api.millionverifier.com/api/v3/credits?api=${key}`
      : `https://emailverifier.reoon.com/api/v1/check-account-balance/?key=${key}`,
    { signal: AbortSignal.timeout(10_000) },
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || data.result === 'error' || data.status === 'error') throw new Error('KEY_REFUSED');
  const credits =
    provider === 'millionverifier'
      ? Number(data.credits)
      : Number(data.remaining_daily_credits || 0) + Number(data.remaining_instant_credits || 0);
  return Number.isFinite(credits) ? credits : null;
}

export async function verifyEmailAddress(
  email: string,
  keys: { millionVerifierApiKey?: string; reoonApiKey?: string },
): Promise<EmailVerificationResult> {
  const mvKey = keys.millionVerifierApiKey;
  if (mvKey) {
    try {
      return await verifyWithMillionVerifier(email, mvKey);
    } catch {
      // Fall through to Reoon or native DNS verification
    }
  }

  const reoonKey = keys.reoonApiKey;
  if (reoonKey) {
    try {
      return await verifyWithReoon(email, reoonKey);
    } catch {
      // Fall through to native DNS verification
    }
  }

  return verifyNativeMxSyntax(email);
}
