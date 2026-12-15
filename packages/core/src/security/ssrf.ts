import { lookup } from 'node:dns/promises';
import net from 'node:net';

/**
 * SSRF Guard for user-supplied outbound webhook URLs (OverRoi Security Checklist).
 * Requires HTTPS (allows HTTP loopback only when ALLOW_LOCAL_WEBHOOKS=true),
 * resolves DNS, and refuses private, loopback, link-local, CGNAT (100.64/10),
 * IPv6 ULA, and cloud metadata endpoints.
 */

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local & cloud metadata 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const norm = ip.toLowerCase();
  if (norm === '::1' || norm === '::') return true;
  if (norm.startsWith('fc') || norm.startsWith('fd')) return true; // ULA fc00::/7
  if (norm.startsWith('fe8') || norm.startsWith('fe9') || norm.startsWith('fea') || norm.startsWith('feb')) {
    return true; // link-local fe80::/10
  }
  if (norm.startsWith('::ffff:')) {
    const v4 = norm.slice(7);
    if (net.isIPv4(v4)) return isPrivateIpv4(v4);
  }
  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIpv4(ip);
  if (net.isIPv6(ip)) return isPrivateIpv6(ip);
  return true;
}

export async function assertSafeWebhookUrl(rawUrl: string): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SsrfBlockedError('URL de webhook inválida.');
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError('URL de webhook não pode conter credenciais embutidas.');
  }

  const allowLocal = String(process.env.ALLOW_LOCAL_WEBHOOKS || '').toLowerCase() === 'true';
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (parsed.protocol !== 'https:') {
    const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (!(allowLocal && parsed.protocol === 'http:' && isLoopback)) {
      throw new SsrfBlockedError('Webhooks de saída exigem HTTPS.');
    }
    return parsed.toString();
  }

  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new SsrfBlockedError('Host interno não permitido para webhooks.');
  }

  if (net.isIP(host)) {
    if (isBlockedIpAddress(host)) {
      throw new SsrfBlockedError('Endereço IP privado ou reservado bloqueado (SSRF).');
    }
    return parsed.toString();
  }

  const records = await lookup(host, { all: true });
  if (records.length === 0) {
    throw new SsrfBlockedError('Não foi possível resolver o DNS do webhook.');
  }
  for (const rec of records) {
    if (isBlockedIpAddress(rec.address)) {
      throw new SsrfBlockedError(`Destino resolve para IP privado bloqueado (${rec.address}).`);
    }
  }

  return parsed.toString();
}
