import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createOverRoiOidc, type OverRoiOidcClient } from '@overroi/id-sdk/oidc';
import { getOverRoiConfig, hasOverRoiServerCredentials } from '@overb2b/core';

export const OIDC_TX_COOKIE_NAME = 'overb2b_oidc_tx';
export const OIDC_NEXT_COOKIE_NAME = 'overb2b_oidc_next';
export const OIDC_LINK_COOKIE_NAME = 'overb2b_oidc_link';
export const OIDC_INVITE_COOKIE = { name: 'overb2b_invite_id', path: '/api/auth/invite' };

function getAppSecret(): string {
  return process.env.APP_SECRET || 'overb2b-dev-jwt-secret-change-in-production';
}

export function getOidcSealingKey(): Uint8Array {
  const digest = createHash('sha256').update(`${getAppSecret()}:overroi-oidc-tx-v1`).digest();
  return new Uint8Array(digest);
}

const DISCOVERY_ATTEMPT_MS = 3_000;
const DISCOVERY_MAX_BYTES = 65_536; // Mesmo limite de leitura do SDK.

// fetch resolve ao chegar o cabeçalho. Inclua o corpo no prazo da primeira
// tentativa sem entregar ao SDK um documento parcial ou ler sem limite.
async function readDiscovery(response: Response): Promise<Response> {
  if (response.status !== 200 || !response.body) return response;
  const reader = response.body.getReader();
  const bytes = new Uint8Array(DISCOVERY_MAX_BYTES);
  let size = 0;
  try {
    if (Number(response.headers.get('content-length')) > bytes.length) {
      throw new RangeError('Descoberta OIDC grande demais');
    }
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.byteLength > bytes.length) throw new RangeError('Descoberta OIDC grande demais');
      bytes.set(value, size);
      size += value.byteLength;
    }
    return new Response(bytes.subarray(0, size));
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

// Só repete o GET da descoberta. O sinal do SDK limita a soma das tentativas.
const fetchOidc: typeof fetch = async (input, init) => {
  if (typeof input !== 'string' || !input.endsWith('/.well-known/openid-configuration') ||
      (init?.method ?? 'GET') !== 'GET') {
    return fetch(input, init);
  }

  const attempt = () => {
    const limit = AbortSignal.timeout(DISCOVERY_ATTEMPT_MS);
    return init?.signal ? AbortSignal.any([init.signal, limit]) : limit;
  };
  const signal = attempt();
  try {
    const response = await fetch(input, { ...init, signal });
    if (![502, 503, 504].includes(response.status) || response.headers.has('retry-after')) {
      return await readDiscovery(response);
    }
    await response.body?.cancel();
  } catch (error) {
    const cause = error instanceof Error ? error.cause : null;
    const transient = cause && typeof cause === 'object' && 'code' in cause &&
      ['ECONNRESET', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_SOCKET'].includes(String(cause.code));
    if (!signal.aborted && !transient) throw error;
  }
  init?.signal?.throwIfAborted();
  return fetch(input, { ...init, signal: attempt() });
};

// As rotas Next podem carregar módulos separados no mesmo processo. Uma
// única entrada por processo, sem armazenar requisições, cookies ou transações.
const runtime = globalThis as typeof globalThis & {
  overb2bOidc?: { key: string; client: OverRoiOidcClient };
};

export function getOverRoiOidcClient(): OverRoiOidcClient | null {
  const cfg = getOverRoiConfig();
  if (!cfg.oidcEnabled || !hasOverRoiServerCredentials(cfg)) {
    delete runtime.overb2bOidc;
    return null;
  }

  const options = {
    issuer: cfg.idUrl,
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    redirectUri: cfg.oidcRedirectUri,
    scope: 'openid email profile',
    timeoutMs: 6_000,
  };
  const key = createHash('sha256').update(JSON.stringify(options)).digest('hex');
  if (runtime.overb2bOidc?.key === key) return runtime.overb2bOidc.client;

  const client = createOverRoiOidc({ ...options, fetch: fetchOidc });
  runtime.overb2bOidc = { key, client };
  return client;
}

export function isSecureCookieEnv(): boolean {
  const appUrl = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || '';
  return process.env.NODE_ENV === 'production' && appUrl.startsWith('https://');
}

export interface LinkIntentPayload {
  userId: string;
  organizationId: string;
  exp: number;
}

export function sealLinkIntent(userId: string, organizationId: string): string {
  const payload: LinkIntentPayload = {
    userId,
    organizationId,
    exp: Math.floor(Date.now() / 1000) + 600,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', `${getAppSecret()}:oidc-link`).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function openLinkIntent(raw: string | undefined | null): LinkIntentPayload | null {
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = createHmac('sha256', `${getAppSecret()}:oidc-link`).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as LinkIntentPayload;
    if (!parsed.userId || !parsed.organizationId || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
