import { platformKeys, query, SupplierError, type InboxKitAccess } from '@overb2b/core';
import { HttpError } from './auth';

/** Above this yearly price, a domain needs the operator. */
export const MAX_DOMAIN_PRICE = 25;
/** Limit of the mailbox service. */
export const PER_DOMAIN = 5;

export async function supplier(): Promise<InboxKitAccess> {
  const keys = await platformKeys();
  if (!keys.inboxKitApiKey)
    throw new HttpError('A contratação de caixas ainda não está disponível. Fale com o suporte.', 409);
  return { key: keys.inboxKitApiKey, workspace: keys.inboxKitWorkspace };
}

const DOMAIN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
export function domainName(raw: string): string {
  const name = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[/?#].*$/, '');
  if (!DOMAIN.test(name)) throw new HttpError('Informe um domínio válido, como suaempresa.com.br.');
  return name;
}

/** Reserves the name before talking to the service, so two requests never register the same domain. */
export async function reserveDomain(
  organizationId: string,
  userId: string,
  name: string,
  source: 'nameservers' | 'cloudflare' | 'bought',
): Promise<string> {
  const { rows } = await query<{ id: string }>(
    `insert into mail_domains(organization_id,name,source,created_by) values($1,$2,$3,$4)
     on conflict do nothing returning id`,
    [organizationId, name, source, userId],
  );
  if (rows[0]) return rows[0].id;
  const mine = await query(
    "select 1 from mail_domains where name=$1 and organization_id=$2 and status not in ('failed','removed')",
    [name, organizationId],
  );
  throw new HttpError(
    mine.rowCount
      ? 'Este domínio já está na sua lista.'
      : 'Este domínio não está disponível. Fale com o suporte.',
    409,
  );
}
/** The supplier still holds it from another organization, with its DNS pointed. Only the support can release it. */
export async function refuseForeignDomain(organizationId: string, name: string) {
  const { rowCount } = await query(
    'select 1 from mail_domains where name=$1 and organization_id<>$2 and supplier_uid is not null',
    [name, organizationId],
  );
  if (rowCount) throw new HttpError('Este domínio não está disponível. Fale com o suporte.', 409);
}

/** Without an answer, the supplier may have kept the domain. The record stays to tell whose it is. */
export const abandonDomain = (id: string, e: unknown) =>
  e instanceof SupplierError && !e.uncertain
    ? dropDomain(id)
    : query("update mail_domains set status='failed',error='Sem resposta do fornecedor.' where id=$1", [id]);

export const dropDomain = (id: string) => query('delete from mail_domains where id=$1', [id]);
