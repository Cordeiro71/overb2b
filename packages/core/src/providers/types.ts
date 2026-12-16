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
  defaultWebhookUrl?: string;
}

export interface EmailVerificationResult {
  email: string;
  status: 'pending' | 'valid' | 'catch_all' | 'invalid' | 'risky';
  provider: string;
  detail?: string;
}
