import { lookup } from 'node:dns/promises';
import net from 'node:net';
import { isBlockedIpAddress } from '@overb2b/core';
import { HttpError } from './auth';

/** Mail servers typed by a user must be public. Otherwise the form becomes a scanner of the internal network. */
export async function assertPublicMailHost(...hosts: string[]) {
  if (String(process.env.ALLOW_LOCAL_WEBHOOKS || '').toLowerCase() === 'true') return;
  for (const raw of new Set(hosts.map((h) => h.trim().toLowerCase()))) {
    const fail = () => {
      throw new HttpError('Servidor de e-mail inválido: ' + raw + '. Confira o endereço.', 400);
    };
    if (net.isIP(raw)) {
      if (isBlockedIpAddress(raw)) fail();
      continue;
    }
    if (!raw.includes('.') || raw.endsWith('.local') || raw.endsWith('.internal')) fail();
    const records = await lookup(raw, { all: true }).catch(() => []);
    if (!records.length || records.some((r) => isBlockedIpAddress(r.address))) fail();
  }
}
