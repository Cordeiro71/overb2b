import { SupplierError, supplierRequest } from './supplier.js';

/** Google Workspace mailboxes on the customer's own domain. https://docs.inboxkit.com */
export interface InboxKitAccess {
  key: string;
  workspace?: string;
}
const base = 'https://api.inboxkit.com/v1/api';

function call<T>(
  access: InboxKitAccess,
  method: 'GET' | 'POST',
  path: string,
  body?: object,
): Promise<T> {
  return supplierRequest<T>('InboxKit', base + path, {
    method,
    headers: {
      Authorization: `Bearer ${access.key}`,
      'Content-Type': 'application/json',
      ...(access.workspace && { 'X-Workspace-Id': access.workspace }),
    },
    body: body && JSON.stringify(body),
  });
}

export interface InboxKitAccount {
  balance: number | null;
  /** In wallet credits. */
  mailboxPrice: number | null;
}
const amount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export async function inboxKitAccount(access: InboxKitAccess): Promise<InboxKitAccount> {
  const r = await call<{ credits_remaining?: number; credits_per_google_mailbox?: number }>(
    access,
    'GET',
    '/account',
  );
  return { balance: amount(r.credits_remaining), mailboxPrice: amount(r.credits_per_google_mailbox) };
}

/** Domains and mailboxes belong to a workspace. A new account already has one. */
export async function inboxKitWorkspace(access: InboxKitAccess): Promise<string | null> {
  const r = await call<{ workspaces?: { uid: string }[] }>(access, 'GET', '/workspaces/list');
  return r.workspaces?.[0]?.uid ?? null;
}

interface NameserverAnswer {
  result?: { domain?: string; nameservers?: string[]; uid?: string }[];
}
export async function inboxKitNameservers(access: InboxKitAccess, domain: string, renew = false) {
  const path = renew ? '/domains/nameservers/regenerate' : '/domains/nameservers';
  let answer: NameserverAnswer;
  try {
    answer = await call<NameserverAnswer>(access, 'POST', path, { domains: [domain] });
  } catch (e) {
    // Already in the workspace. The answer carries the same data.
    if (!(e instanceof SupplierError && e.status === 409 && (e.body as NameserverAnswer)?.result))
      throw e;
    answer = e.body as NameserverAnswer;
  }
  const found = answer.result?.find((r) => r.domain?.toLowerCase() === domain) ?? answer.result?.[0];
  if (!found?.uid && !found?.nameservers?.length)
    throw new SupplierError('InboxKit: resposta sem os servidores DNS.', 400, answer);
  return { uid: found.uid ?? null, nameservers: found.nameservers ?? [] };
}

export type CloudflareAnswer = { uid: string } | { conflict: string[] } | { error: string };
/** The token is sent once and is not stored here. */
export async function inboxKitCloudflare(
  access: InboxKitAccess,
  domain: string,
  token: string,
): Promise<CloudflareAnswer> {
  const r = await call<{
    domains?: { uid?: string; name?: string }[];
    results?: {
      zone_name?: string;
      success?: boolean;
      uid?: string;
      error?: string;
      dns_conflict?: { has_conflict?: boolean; labels?: string[] };
    }[];
    message?: string;
  }>(access, 'POST', '/cloudflare-domains/connect', {
    auth_type: 'api_token',
    api_token: token,
    domains: [domain],
    validateDNS: true,
  });
  const result = r.results?.find((x) => x.zone_name?.toLowerCase() === domain) ?? r.results?.[0];
  const uid = result?.uid ?? r.domains?.find((d) => d.name?.toLowerCase() === domain)?.uid;
  if (uid) return { uid };
  if (result?.dns_conflict?.has_conflict) return { conflict: result.dns_conflict.labels ?? [] };
  return { error: result?.error || r.message || 'sem detalhes' };
}

export interface FoundDomain {
  name: string;
  price: number | null;
}
export async function inboxKitSearch(access: InboxKitAccess, term: string): Promise<FoundDomain[]> {
  const r = await call<{
    domains?: {
      name: string;
      price?: number;
      available?: boolean;
      is_premium?: boolean;
      banned?: boolean;
      google_workspace_available?: boolean;
    }[];
  }>(access, 'POST', '/domains/search', {
    page: 1,
    num: 12,
    ...(term.includes('.') ? { domain: term } : { keyword: term }),
    show_unavailable: false,
    check_google_workspace_availability: true,
    check_ms365_workspace_availability: false,
    registration_years: 1,
  });
  return (r.domains ?? [])
    .filter((d) => d.available && !d.banned && !d.is_premium && d.google_workspace_available !== false)
    .map((d) => ({ name: d.name.toLowerCase(), price: amount(d.price) }));
}

export interface DomainContact {
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  organization?: string;
  address_line1: string;
  city: string;
  state: string;
  country: string;
  postal_code: string;
}
export async function inboxKitRegister(
  access: InboxKitAccess,
  domain: string,
  contact: DomainContact,
): Promise<string | null> {
  const r = await call<{ domain_uids?: string[] }>(access, 'POST', '/domains/register', {
    domains: [{ name: domain, registration_years: 1 }],
    use_wallet_balance: true,
    contact_details: contact,
  });
  return r.domain_uids?.[0] ?? null;
}

export interface SupplierDomain {
  uid: string;
  name: string;
  status: string;
  nameservers: string[];
}
export async function inboxKitDomains(
  access: InboxKitAccess,
  filter: { uids?: string[]; keywords?: string },
) {
  const r = await call<{
    domains?: { uid: string; name: string; status: string; nameservers?: string[] }[];
  }>(access, 'POST', '/domains/list', { page: 1, limit: 100, ...filter });
  return (r.domains ?? []).map((d) => ({
    uid: d.uid,
    name: d.name.toLowerCase(),
    status: d.status,
    nameservers: d.nameservers ?? [],
  }));
}
/** Asks the service to look at the nameservers again. The status comes from the list. */
export const inboxKitCheckNameservers = (access: InboxKitAccess, domains: string[]) =>
  call(access, 'POST', '/domains/nameservers/check-propagation', { domains });

export interface SupplierMailbox {
  uid: string;
  username: string;
  status: string;
  renewsAt: string | null;
}
type RawMailbox = { uid: string; username: string; status: string; renewal_date?: string | null };
const mailbox = (m: RawMailbox): SupplierMailbox => ({
  uid: m.uid,
  username: m.username?.toLowerCase(),
  status: m.status,
  renewsAt: m.renewal_date && Date.parse(m.renewal_date) > 0 ? m.renewal_date : null,
});

/** Charges the wallet. Never repeat it without looking for the mailbox first. */
export async function inboxKitBuy(
  access: InboxKitAccess,
  box: { first_name: string; last_name: string; username: string; domain_name: string },
): Promise<string> {
  const r = await call<{ mailboxes?: RawMailbox[] }>(access, 'POST', '/mailboxes/buy', {
    use_wallet_balance: true,
    mailboxes: [{ ...box, platform: 'GOOGLE' }],
  });
  const uid = r.mailboxes?.[0]?.uid;
  // Accepted without an identifier. Treated as a lost answer, so it is looked up before another purchase.
  if (!uid) throw new SupplierError('InboxKit: compra aceita sem identificador.', 0, r);
  return uid;
}

export async function inboxKitMailboxes(
  access: InboxKitAccess,
  filter: { uids?: string[]; domain?: string },
): Promise<SupplierMailbox[]> {
  const r = await call<{ mailboxes?: RawMailbox[] }>(access, 'POST', '/mailboxes/list', {
    page: 1,
    limit: 100,
    ...filter,
  });
  return (r.mailboxes ?? []).map(mailbox);
}

export async function inboxKitCredentials(access: InboxKitAccess, uid: string): Promise<string | null> {
  const r = await call<{ app_password?: string }>(
    access,
    'GET',
    '/mailboxes/show-credentials?uid=' + encodeURIComponent(uid),
  );
  return r.app_password?.replace(/\s+/g, '') || null;
}

export async function inboxKitFailure(access: InboxKitAccess, uid: string) {
  const r = await call<{ data?: { failure_message?: string; failure_code?: string } }>(
    access,
    'POST',
    '/mailboxes/failure-reason',
    { uid },
  );
  return { code: r.data?.failure_code ?? null, message: r.data?.failure_message ?? null };
}

/** The mailbox works until the end of the paid period and is not renewed. Safe to repeat. */
export async function inboxKitCancel(access: InboxKitAccess, uid: string): Promise<string | null> {
  const r = await call<{
    data?: Record<
      'scheduled' | 'already_scheduled',
      { uid: string; scheduled_date?: string }[] | undefined
    >;
  }>(access, 'POST', '/mailboxes/cancel', { uids: [uid] });
  const entry = [...(r.data?.scheduled ?? []), ...(r.data?.already_scheduled ?? [])].find(
    (m) => m.uid === uid,
  );
  return entry?.scheduled_date ?? null;
}
