import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const KEY_LENGTH = 64;
// Keeps unknown addresses as slow as known ones, so the login does not reveal who has an account.
const DECOY = '00000000000000000000000000000000:' + '00'.repeat(KEY_LENGTH);

// The async variant runs outside the event loop. Concurrent logins must not freeze every other request.
function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, KEY_LENGTH, (error, key) => (error ? reject(error) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await derive(password, salt)).toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash?: string | null): Promise<boolean> {
  const [salt, expectedHex] = (storedHash?.includes(':') ? storedHash : DECOY).split(':');
  const derived = await derive(password, salt);
  const expected = Buffer.from(expectedHex, 'hex');
  return Boolean(storedHash) && derived.length === expected.length && timingSafeEqual(derived, expected);
}
