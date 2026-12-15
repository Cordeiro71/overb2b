import type { MailboxCredentials } from './types.js';

/**
 * Optional Hybrid Warmup Bridge (Phase 1 SaaS / Agency)
 * Syncs newly created mailboxes with Instantly API v2 for external warmup while your native pool grows.
 */
export async function syncMailboxToInstantlyWarmup(
  input: {
    email: string;
    firstName: string;
    lastName: string;
    credentials: MailboxCredentials;
    dailyWarmupTarget: number;
  },
  apiKey?: string,
): Promise<{ synced: boolean; detail: string }> {
  const token = apiKey || process.env.INSTANTLY_API_KEY;
  if (!token) {
    return {
      synced: false,
      detail: 'Aquecimento externo indisponível. Configure a chave do Instantly em Organização.',
    };
  }

  const res = await fetch('https://api.instantly.ai/api/v2/accounts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: input.email,
      first_name: input.firstName,
      last_name: input.lastName,
      smtp_host: input.credentials.smtpHost,
      smtp_port: input.credentials.smtpPort,
      smtp_username: input.credentials.username,
      smtp_password: input.credentials.password,
      imap_host: input.credentials.imapHost,
      imap_port: input.credentials.imapPort,
      imap_username: input.credentials.username,
      imap_password: input.credentials.password,
      warmup: {
        limit: input.dailyWarmupTarget,
        increment: 'auto',
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Instantly Warmup Bridge HTTP ${res.status}: ${errText.slice(0, 250)}`);
  }

  return { synced: true, detail: 'Sincronizado com pool externo Instantly API v2.' };
}
