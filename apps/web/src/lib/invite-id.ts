import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { getOverRoiConfig } from '@overb2b/core';
import { getOidcSealingKey, isSecureCookieEnv, OIDC_INVITE_COOKIE as cookie } from '@/lib/overroi-oidc';

type InviteIdentity = {
  sub: string;
  issuer: string;
  email: string;
  name: string;
  inviteId: string | null;
};

// Prova temporária da identidade verificada pelo ID. Não é sessão e não dá acesso à equipe.
export async function rememberInvite(identity: InviteIdentity) {
  const value = await new EncryptJWT({ ...identity, nonce: randomUUID() })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setAudience(cookie.name)
    .setIssuedAt()
    .setExpirationTime('10m')
    .encrypt(getOidcSealingKey());
  (await cookies()).set(cookie.name, value, {
    path: cookie.path, httpOnly: true, sameSite: 'lax', secure: isSecureCookieEnv(), maxAge: 600,
  });
}

export async function readInvite() {
  const value = (await cookies()).get(cookie.name)?.value;
  const cfg = getOverRoiConfig();
  if (!value || !cfg.oidcEnabled) return null;
  try {
    const { payload } = await jwtDecrypt<InviteIdentity & { nonce: string }>(value, getOidcSealingKey(), {
      audience: cookie.name,
      requiredClaims: ['exp', 'email', 'sub', 'nonce'],
      keyManagementAlgorithms: ['dir'],
      contentEncryptionAlgorithms: ['A256GCM'],
    });
    return payload.issuer === cfg.idUrl ? payload : null;
  } catch {
    return null;
  }
}

export async function forgetInvite() {
  (await cookies()).delete(cookie);
}
