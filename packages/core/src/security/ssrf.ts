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

const blocked = new net.BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local and cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3], // multicast and reserved
] as const)
  blocked.addSubnet(address, bits, 'ipv4');
for (const [address, bits] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96], // NAT64 reaches IPv4
  ['64:ff9b:1::', 48],
  ['2002::', 16], // 6to4 embeds IPv4
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const)
  blocked.addSubnet(address, bits, 'ipv6');

/** The last 32 bits of ::ffff:a.b.c.d or ::a.b.c.d in any spelling, or null for a native IPv6 address. */
function embeddedIpv4(ip: string): string | null {
  // The URL parser gives the shortest form, with the IPv4 tail in hexadecimal.
  const short = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const tail = short.match(/^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!tail) return null;
  const [high, low] = [parseInt(tail[1], 16), parseInt(tail[2], 16)];
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

export function isBlockedIpAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return blocked.check(ip, 'ipv4');
  const address = ip.split('%')[0];
  if (!net.isIPv6(address)) return true;
  const v4 = embeddedIpv4(address);
  return v4 ? blocked.check(v4, 'ipv4') : blocked.check(address, 'ipv6');
}

/**
 * Mail servers typed by a user must be public. Otherwise the form becomes a scanner of the internal network.
 * Returns the refused host, or null when all are fine.
 */
export async function findPrivateMailHost(...hosts: string[]): Promise<string | null> {
  if (String(process.env.ALLOW_LOCAL_WEBHOOKS || '').toLowerCase() === 'true') return null;
  for (const raw of new Set(hosts.map((h) => h.trim().toLowerCase()))) {
    if (net.isIP(raw)) {
      if (isBlockedIpAddress(raw)) return raw;
      continue;
    }
    if (!raw.includes('.') || /\.(?:local|internal|localhost)\.?$/.test(raw)) return raw;
    const records = await lookup(raw, { all: true }).catch(() => []);
    if (!records.length || records.some((r) => isBlockedIpAddress(r.address))) return raw;
  }
  return null;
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

  if (host === 'localhost' || /\.(?:local|internal|localhost)\.?$/.test(host)) {
    throw new SsrfBlockedError('Host interno não permitido para webhooks.');
  }

  if (net.isIP(host)) {
    if (isBlockedIpAddress(host)) {
      throw new SsrfBlockedError('Endereço IP privado ou reservado bloqueado (SSRF).');
    }
    return parsed.toString();
  }

  const records = await lookup(host, { all: true }).catch(() => []);
  if (records.length === 0) {
    throw new SsrfBlockedError('Não foi possível resolver o DNS do webhook.');
  }
  for (const rec of records) {
    if (isBlockedIpAddress(rec.address)) {
      throw new SsrfBlockedError(`O webhook aponta para um endereço interno bloqueado.`);
    }
  }

  return parsed.toString();
}
