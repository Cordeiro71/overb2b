export interface FirstSteps {
  available: boolean;
  visible: boolean;
  completed: boolean;
  clientId: string | null;
  organization: string;
  member: boolean;
  email: string | null;
  boxes: FirstBox[];
  draft: {
    campaignId: string;
    name: string;
    mailboxId: string | null;
    subject: string;
    body: string;
    revision: string;
  } | null;
  test: {
    attempt: string;
    state: 'sending' | 'accepted' | 'unknown' | 'failed' | 'confirmed';
    sentAt: string;
    mailboxId: string;
    campaignId: string;
    revision: string;
  } | null;
  retryAt: string | null;
}

export interface FirstBox {
  id: string;
  email: string;
  verified: boolean;
  status: string;
  readyAt: string;
  dnsScore: number;
  dnsCheckedAt: string | null;
  dnsHealth: Record<string, unknown>;
  hasContacts: boolean;
}
