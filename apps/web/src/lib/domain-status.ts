export interface DomainStatus {
  dns_score: number;
  dns_checked_at: string | null;
  dns_health?: { nextCheckAt?: string | null };
}

export function waitingForDns(box: DomainStatus) {
  // Reports from connection and manual checks have no schedule yet. A null
  // nextCheckAt means the worker reached the end of this series.
  return box.dns_score < 90 && box.dns_health?.nextCheckAt !== null;
}

export function campaignMailboxUrl(clientId: string) {
  return clientId ? '/api/mailboxes?clientId=' + encodeURIComponent(clientId) + '&includeShared=1' : null;
}

export function campaignPollInterval(data?: { mailboxes: DomainStatus[] }) {
  return !data?.mailboxes.length || data.mailboxes.some(waitingForDns) ? 30_000 : undefined;
}
