import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { assertSafeWebhookUrl, isBlockedIpAddress } from '@overb2b/core';

/** Sends to the address that was checked, so the name cannot point somewhere else in the meantime. */
async function post(url: URL, body: string): Promise<number> {
  const local = String(process.env.ALLOW_LOCAL_WEBHOOKS || '').toLowerCase() === 'true';
  if (local) {
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(8_000),
    });
    await res.body?.cancel();
    return res.status;
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const { address, family } = await lookup(host);
  if (isBlockedIpAddress(address)) throw new Error('O webhook aponta para um endereço interno bloqueado.');
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'POST',
        agent: false,
        lookup: (_host, options, cb) =>
          options.all ? cb(null, [{ address, family }]) : cb(null, address, family),
        signal: AbortSignal.timeout(8_000),
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      },
      (res) => {
        res.destroy();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

/** Delivers one notice. A server failure gets a second chance, a refusal does not. Throws with the reason. */
export async function postWebhook(rawUrl: string, payload: unknown): Promise<number> {
  const url = new URL(await assertSafeWebhookUrl(rawUrl));
  const body = JSON.stringify(payload);
  for (let attempt = 1; ; attempt += 1) {
    let status = 0;
    try {
      status = await post(url, body);
      if (status >= 200 && status < 300) return status;
    } catch (err) {
      if (attempt >= 2) throw err;
    }
    if (attempt >= 2 || (status && status < 500 && status !== 429)) throw new Error('http_' + status);
    await new Promise((done) => setTimeout(done, 1_500));
  }
}
