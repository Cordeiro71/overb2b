import type { ProvisionedMailbox, ProvisionMailboxRequest } from './types.js';

/**
 * Zapmail White-Label Provisioning Adapter
 * Provisions isolated Google Workspace & Microsoft 365 mailboxes with automated SPF/DKIM/DMARC.
 */
export async function provisionZapmailMailboxes(
  req: ProvisionMailboxRequest,
  apiKey?: string,
): Promise<{ mode: 'live'; mailboxes: ProvisionedMailbox[] }> {
  const key = apiKey || process.env.ZAPMAIL_API_KEY;
  if (!key) {
    throw new Error(
      'Chave ZAPMAIL_API_KEY não configurada. Adicione em Configurações > Integrações para provisionar caixas Google/Microsoft via Zapmail.',
    );
  }

  const response = await fetch('https://api.zapmail.ai/api/v1/mailboxes/provision', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      domain: req.domain,
      quantity: req.count,
      provider: req.providerType === 'microsoft' ? 'microsoft365' : 'google_workspace',
      firstName: req.firstNamePrefix,
      lastName: req.lastNamePrefix,
    }),
    signal: AbortSignal.timeout(25_000),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Zapmail API erro ${response.status}: ${body.slice(0, 300)}`);
  }

  const data = (await response.json()) as {
    accounts?: Array<{
      id: string;
      email: string;
      firstName?: string;
      lastName?: string;
      smtpHost?: string;
      smtpPort?: number;
      imapHost?: string;
      imapPort?: number;
      password: string;
    }>;
  };

  const isMs = req.providerType === 'microsoft';
  const mailboxes: ProvisionedMailbox[] = (data.accounts || []).map((acc) => ({
    email: acc.email.toLowerCase(),
    displayName: `${acc.firstName || req.firstNamePrefix} ${acc.lastName || req.lastNamePrefix}`.trim(),
    provider: isMs ? 'microsoft' : 'google',
    externalRef: `zapmail:${acc.id}`,
    credentials: {
      smtpHost: acc.smtpHost || (isMs ? 'smtp.office365.com' : 'smtp.gmail.com'),
      smtpPort: acc.smtpPort || 587,
      smtpSecure: false,
      imapHost: acc.imapHost || (isMs ? 'outlook.office365.com' : 'imap.gmail.com'),
      imapPort: acc.imapPort || 993,
      imapSecure: true,
      username: acc.email,
      password: acc.password,
    },
  }));

  return { mode: 'live', mailboxes };
}
