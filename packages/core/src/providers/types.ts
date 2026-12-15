export interface MailboxCredentials {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  username: string;
  password: string;
}

export interface OrganizationIntegrationSettings {
  millionVerifierApiKey?: string;
  reoonApiKey?: string;
  zapmailApiKey?: string;
  maildosoApiKey?: string;
  instantlyApiKey?: string;
  defaultWebhookUrl?: string;
}

export interface ProvisionMailboxRequest {
  domain: string;
  count: number;
  firstNamePrefix: string;
  lastNamePrefix: string;
  providerType: 'google' | 'microsoft' | 'smtp';
}

export interface ProvisionedMailbox {
  email: string;
  displayName: string;
  provider: 'google' | 'microsoft' | 'maildoso' | 'zapmail' | 'smtp';
  credentials: MailboxCredentials;
  externalRef: string;
}

export interface EmailVerificationResult {
  email: string;
  status: 'pending' | 'valid' | 'catch_all' | 'invalid' | 'risky';
  provider: string;
  detail?: string;
}
