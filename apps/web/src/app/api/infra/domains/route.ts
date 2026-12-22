import { z } from 'zod';
import {
  inboxKitCloudflare,
  inboxKitNameservers,
  inboxKitRegister,
  inboxKitSearch,
  lookupMxProvider,
  query,
  SupplierError,
} from '@overb2b/core';
import { handleApiError, HttpError, requireAdmin } from '@/lib/auth';
import {
  abandonDomain,
  domainName,
  dropDomain,
  MAX_DOMAIN_PRICE,
  refuseForeignDomain,
  reserveDomain,
  supplier,
} from '@/lib/infra';
import { countDomains, requireRoom, withOrganizationLock } from '@/lib/plan';

const id = z.string().regex(/^[1-9]\d{0,17}$/);
const text = (max: number) => z.string().trim().min(2).max(max);
const contact = z.object({
  first_name: text(60),
  last_name: text(60),
  email: z.string().trim().email(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[\d\s().-]{10,20}$/)
    .transform((v) => {
      const digits = v.replace(/\D/g, '');
      return '+' + (v.startsWith('+') || digits.length > 11 ? digits : '55' + digits);
    }),
  organization: z.string().trim().max(100).optional(),
  address_line1: text(120),
  city: text(60),
  state: text(40),
  country: z.string().trim().length(2).toUpperCase(),
  postal_code: z.string().trim().min(4).max(12),
});
const request = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('nameservers'),
    name: z.string().max(260),
    replaceMail: z.boolean().default(false),
  }),
  z.object({
    mode: z.literal('cloudflare'),
    name: z.string().max(260),
    token: z.string().trim().min(20).max(500),
  }),
  z.object({ mode: z.literal('buy'), name: z.string().max(260), contact }),
  z.object({ mode: z.literal('renew'), id }),
]);

const IN_USE =
  'Este domínio já recebe e-mails. Conectar aqui faria esse e-mail parar. Use um domínio só para prospecção.';
const offline = (e: unknown, message: string): never => {
  if (!(e instanceof SupplierError)) throw e;
  console.error('[Domínios]', e.message);
  throw new HttpError(message, e.uncertain ? 503 : 400);
};

export async function POST(req: Request) {
  try {
    const session = await requireAdmin();
    const parsed = request.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError('Confira os dados informados.');
    const d = parsed.data;
    const access = await supplier();
    const org = session.organizationId;

    if (d.mode === 'renew') {
      const { rows } = await query<{ name: string }>(
        "select name from mail_domains where id=$1 and organization_id=$2 and status='expired'",
        [d.id, org],
      );
      if (!rows[0]) throw new HttpError('Domínio não encontrado.', 404);
      const fresh = await inboxKitNameservers(access, rows[0].name, true).catch((e) =>
        offline(e, 'Não foi possível gerar novos servidores agora. Tente de novo em instantes.'),
      );
      await query(
        "update mail_domains set status='waiting_dns',nameservers=$2,supplier_uid=coalesce($3,supplier_uid),error=null where id=$1",
        [d.id, fresh!.nameservers, fresh!.uid],
      );
      return Response.json({ id: d.id });
    }

    const name = domainName(d.name);
    if (d.mode === 'nameservers') {
      const mx = await lookupMxProvider(name);
      if (mx.failed && !d.replaceMail)
        throw new HttpError('O DNS não respondeu. Tente de novo em instantes.', 503);
      if (mx.mxHost && !d.replaceMail)
        return Response.json({ error: IN_USE, needsConfirmation: true }, { status: 409 });
      await refuseForeignDomain(org, name);
      const row = await reserveDomain(org, session.userId, name, 'nameservers');
      const result = await inboxKitNameservers(access, name).catch(async (e) => {
        await abandonDomain(row, e);
        return offline(e, 'Não foi possível preparar este domínio. Confira o endereço e tente de novo.');
      });
      await query(
        "update mail_domains set status='waiting_dns',nameservers=$2,supplier_uid=$3 where id=$1",
        [row, result!.nameservers, result!.uid],
      );
      return Response.json({ id: row }, { status: 201 });
    }

    if (d.mode === 'cloudflare') {
      await refuseForeignDomain(org, name);
      const row = await reserveDomain(org, session.userId, name, 'cloudflare');
      const result = await inboxKitCloudflare(access, name, d.token).catch(async (e) => {
        await abandonDomain(row, e);
        return offline(
          e,
          'A Cloudflare recusou o acesso. Confira o token e se o domínio está nessa conta.',
        );
      });
      if (!('uid' in result!)) {
        await dropDomain(row);
        if ('conflict' in result!) throw new HttpError(IN_USE, 409);
        console.error('[Domínios] Cloudflare:', result!.error);
        throw new HttpError(
          'A Cloudflare recusou o acesso. Confira o token e se o domínio está nessa conta.',
        );
      }
      await query('update mail_domains set supplier_uid=$2 where id=$1', [row, result.uid]);
      return Response.json({ id: row }, { status: 201 });
    }

    await requireRoom(org, 'domains', () => countDomains(org));
    const offer = (
      await inboxKitSearch(access, name).catch((e) =>
        offline(e, 'A busca de domínios não respondeu. Tente de novo em instantes.'),
      )
    )?.find((x) => x.name === name);
    if (!offer || offer.price === null || offer.price > MAX_DOMAIN_PRICE)
      throw new HttpError('Este domínio não está mais disponível. Escolha outro.', 409);
    // Counted again with the lock, so two purchases at once never pass the limit.
    const row = await withOrganizationLock(org, async () => {
      await requireRoom(org, 'domains', () => countDomains(org));
      return reserveDomain(org, session.userId, name, 'bought');
    });
    try {
      const uid = await inboxKitRegister(access, name, d.contact);
      await query('update mail_domains set supplier_uid=$2 where id=$1', [row, uid]);
    } catch (e) {
      if (!(e instanceof SupplierError)) throw e;
      console.error('[Domínios] Registro:', e.message);
      // Without an answer it may have been registered. The worker looks for it by name.
      if (!e.uncertain) {
        await dropDomain(row);
        throw new HttpError(
          e.status === 402
            ? 'O registro está indisponível no momento. O suporte já pode resolver, fale com a gente.'
            : 'Não foi possível registrar. Confira os dados do titular ou escolha outro domínio.',
        );
      }
    }
    return Response.json({ id: row }, { status: 201 });
  } catch (e) {
    return handleApiError(e);
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireAdmin();
    const parsed = id.safeParse(new URL(req.url).searchParams.get('id'));
    if (!parsed.success) throw new HttpError('Domínio não encontrado.', 404);
    const { rows } = await query<{ busy: boolean }>(
      `select exists(select 1 from mailbox_orders o left join mailboxes m on m.id=o.mailbox_id where o.domain_id=d.id
         and (o.status in ('queued','creating') or o.status='done' and m.archived_at is null)) busy
       from mail_domains d where id=$1 and organization_id=$2 and status<>'removed'`,
      [parsed.data, session.organizationId],
    );
    if (!rows[0]) throw new HttpError('Domínio não encontrado.', 404);
    if (rows[0].busy)
      throw new HttpError('Este domínio tem caixas. Cancele as caixas antes de remover.', 409);
    await query("update mail_domains set status='removed' where id=$1", [parsed.data]);
    return Response.json({ ok: true });
  } catch (e) {
    return handleApiError(e);
  }
}
