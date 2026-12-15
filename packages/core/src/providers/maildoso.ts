import type { ProvisionedMailbox, ProvisionMailboxRequest } from './types.js';

/**
 * Maildoso White-Label Provisioning Adapter
 * Calls Maildoso REST API when MAILDOSO_API_KEY is configured to create domains & SMTP/Google mailboxes.
 */
export async function provisionMaildosoMailboxes(
  req: ProvisionMailboxRequest,
  apiKey?: string,
): Promise<{ mode: 'live'; mailboxes: ProvisionedMailbox[] }> {
  const key = apiKey || process.env.MAILDOSO_API_KEY;
  if (!key) {
    throw new Error(
      'Chave MAILDOSO_API_KEY não configurada. Adicione em Configurações > Integrações para provisionar caixas via Maildoso.',
    );
  }

  const response = await fetch('https://api.maildoso.com/v1/mailboxes/batch', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      domain: req.domain,
      count: req.count,
      first_name: req.firstNamePrefix,
      last_name: req.lastNamePrefix,
      provider_type: req.providerType,
    }),
    signal: AbortSignal.timeout(25_000),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Maildoso API erro ${response.status}: ${body.slice(0, 300)}`);
  }

  const data = (await response.json()) as {
    mailboxes?: Array<{
      id: string;
      email: string;
      display_name?: string;
      smtp_host: string;
      smtp_port: number;
      imap_host: string;
      imap_port: number;
      username: string;
      password: string;
    }>;
  };

  const mailboxes: ProvisionedMailbox[] = (data.mailboxes || []).map((mb) => ({
    email: mb.email.toLowerCase(),
    displayName: mb.display_name || `${req.firstNamePrefix} ${req.lastNamePrefix}`.trim(),
    provider: 'maildoso',
    externalRef: `maildoso:${mb.id}`,
    credentials: {
      smtpHost: mb.smtp_host,
      smtpPort: mb.smtp_port || 587,
      smtpSecure: mb.smtp_port === 465,
      imapHost: mb.imap_host,
      imapPort: mb.imap_port || 993,
      imapSecure: true,
      username: mb.username || mb.email,
      password: mb.password,
    },
  }));

  return { mode: 'live', mailboxes };
}
