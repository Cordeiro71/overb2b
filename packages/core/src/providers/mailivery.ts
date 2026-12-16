import { SupplierError, supplierRequest } from './supplier.js';
import type { MailboxCredentials } from './types.js';

/** Warmup network. A mailbox is called a "campaign" there. https://mailivery.readme.io */
const base = 'https://app.mailivery.io/api/v1';

function call<T>(key: string, method: string, path: string, form?: Record<string, string>): Promise<T> {
  const body = form && new FormData();
  for (const [name, value] of Object.entries(form ?? {})) body!.append(name, value);
  return supplierRequest<T>(
    'Mailivery',
    base + path,
    { method, headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, body },
    40_000,
  );
}

/** Messages per day are shared by every mailbox of the account. */
export async function mailiveryPool(key: string) {
  const r = await call<{
    data?: { email_per_day?: { total?: number; used?: number; available?: number } };
  }>(key, 'GET', '/account/limits');
  const pool = r.data?.email_per_day;
  return {
    total: Number(pool?.total ?? 0),
    used: Number(pool?.used ?? 0),
    available: Number(pool?.available ?? 0),
  };
}

export interface WarmupAccount {
  id: string;
  /** Signature code of every warmup message this mailbox receives, such as #8WY. */
  filter: string | null;
  status: string | null;
}
export async function mailiveryFind(key: string, email: string): Promise<WarmupAccount | null> {
  try {
    const r = await call<{ data?: { id?: number | string; filter_id?: string; status_code?: string } }>(
      key,
      'GET',
      '/campaigns/email/' + encodeURIComponent(email),
    );
    return r.data?.id
      ? { id: String(r.data.id), filter: r.data.filter_id ?? null, status: r.data.status_code ?? null }
      : null;
  } catch (e) {
    if (e instanceof SupplierError && e.status === 404) return null;
    throw e;
  }
}

export async function mailiveryConnect(
  key: string,
  input: { email: string; name: string; credentials: MailboxCredentials; perDay: number },
): Promise<string> {
  const [first, ...rest] = input.name.replace(/\|.*/, '').trim().split(/\s+/);
  const c = input.credentials;
  const common = {
    email: input.email,
    first_name: first || 'Equipe',
    last_name: rest.join(' ') || 'Comercial',
    email_per_day: String(input.perDay),
    response_rate: '40',
    with_rampup: '1',
    rampup_speed: 'fast',
    timezone: 'America/Sao_Paulo',
    // Every day counts for the two weeks of preparation.
    sending_schedule_presets: 'With Weekends - 8am to 6pm',
  };
  const google = c.smtpHost === 'smtp.gmail.com';
  const r = await call<{ data?: { id?: number | string } }>(
    key,
    'POST',
    google ? '/campaigns/gmail' : '/campaigns/smtp',
    google
      ? { ...common, app_password: c.password }
      : {
          ...common,
          smtp_host: c.smtpHost,
          smtp_port: String(c.smtpPort),
          smtp_username: c.username,
          smtp_password: c.password,
          imap_email: input.email,
          imap_host: c.imapHost,
          imap_port: String(c.imapPort),
          imap_username: c.username,
          imap_password: c.password,
        },
  );
  if (!r.data?.id) throw new SupplierError('Mailivery: caixa aceita sem identificador.', 0, r);
  return String(r.data.id);
}

/** Being already in the wanted state is a success. */
export async function mailiverySwitch(key: string, id: string, action: 'start' | 'pause' | 'resume') {
  try {
    await call(key, 'PATCH', `/campaigns/${encodeURIComponent(id)}/${action}-warmup`);
  } catch (e) {
    const code = e instanceof SupplierError && (e.body as { code?: string } | null)?.code;
    if (code !== 'CAMPAIGN_ALREADY_STARTED' && code !== 'CAMPAIGN_ALREADY_PAUSED') throw e;
  }
}

export async function mailiveryRemove(key: string, id: string) {
  try {
    await call(key, 'DELETE', '/campaigns/' + encodeURIComponent(id));
  } catch (e) {
    if (!(e instanceof SupplierError && e.status === 404)) throw e;
  }
}

/** The code is a word of its own in the signature. */
export function isWarmupMessage(text: string, code: string | null): boolean {
  if (!code || code.length < 3) return false;
  for (let i = text.indexOf(code); i >= 0; i = text.indexOf(code, i + 1))
    if (!/[\p{L}\p{N}]/u.test((text[i - 1] ?? ' ') + (text[i + code.length] ?? ' '))) return true;
  return false;
}

type Bucket = { Total?: number; 'landed In'?: Record<string, number> };
/** Share of the messages of the last 14 days that landed in the inbox instead of spam. */
export function readWarmupMetrics(data: Record<string, { 'Warm Up'?: Bucket }>, today: string) {
  const since = new Date(Date.parse(today) - 13 * 24 * 60 * 60_000).toISOString().slice(0, 10);
  let inbox = 0;
  let spam = 0;
  for (const [day, value] of Object.entries(data)) {
    if (day < since || day > today) continue;
    inbox += Number(value['Warm Up']?.['landed In']?.inbox ?? 0);
    spam += Number(value['Warm Up']?.['landed In']?.spam ?? 0);
  }
  return {
    sentToday: Number(data[today]?.['Warm Up']?.Total ?? 0),
    // A few messages say nothing yet.
    score: inbox + spam >= 5 ? Math.round((10_000 * inbox) / (inbox + spam)) / 100 : null,
  };
}
export async function mailiveryMetrics(key: string, id: string, today: string) {
  const r = await call<{ data?: Record<string, { 'Warm Up'?: Bucket }> | unknown[] }>(
    key,
    'PATCH',
    `/campaigns/${encodeURIComponent(id)}/get-metrics`,
  );
  return readWarmupMetrics(r.data && !Array.isArray(r.data) ? (r.data as never) : {}, today);
}
