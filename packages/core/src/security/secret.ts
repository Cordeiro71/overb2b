import { randomBytes } from 'node:crypto';

declare global {
  // eslint-disable-next-line no-var
  var __overb2bTemporarySecret: string | undefined;
}

/** Missing, too short, or the example that ships in the repository. */
export function weakAppSecret(): boolean {
  const secret = process.env.APP_SECRET || '';
  return secret.length < 24 || secret.startsWith('troque-por');
}

/**
 * Signs sessions. In production a weak value is never used: anyone who reads the repository could sign in as
 * the owner of any organization. A temporary one keeps the app working, and people sign in again after a restart.
 */
export function appSecret(): string {
  if (process.env.NODE_ENV === 'production' && weakAppSecret()) {
    if (!globalThis.__overb2bTemporarySecret) {
      globalThis.__overb2bTemporarySecret = randomBytes(32).toString('hex');
      console.error(
        '[OverB2B] APP_SECRET ausente ou de exemplo. Usando um segredo temporário: as sessões terminam a cada reinício.',
      );
    }
    return globalThis.__overb2bTemporarySecret;
  }
  return process.env.APP_SECRET || 'overb2b-dev-jwt-secret-change-in-production';
}
