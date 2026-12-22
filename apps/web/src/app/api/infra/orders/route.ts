import { z } from 'zod';
import { mailboxSlots, query, withTransaction } from '@overb2b/core';
import { handleApiError, HttpError, requireAdmin } from '@/lib/auth';
import { PER_DOMAIN, supplier } from '@/lib/infra';
import { requireMailbox } from '@/lib/plan';

const id = z.string().regex(/^[1-9]\d{0,17}$/);
const person = z.string().trim().min(2).max(40);
const order = z.object({
  domainId: id,
  clientId: id.nullable(),
  boxes: z
    .array(
      z.object({
        firstName: person,
        lastName: person,
        username: z
          .string()
          .trim()
          .toLowerCase()
          .regex(
            /^[a-z0-9](?:[a-z0-9._-]{0,38}[a-z0-9])?$/,
            'Use só letras, números, ponto e hífen no endereço.',
          ),
      }),
    )
    .min(1)
    .max(PER_DOMAIN),
});

export async function POST(req: Request) {
  try {
    const session = await requireAdmin();
    const parsed = order.safeParse(await req.json().catch(() => null));
    if (!parsed.success)
      throw new HttpError(parsed.error.errors[0]?.message || 'Confira os nomes das caixas.');
    const { domainId, clientId, boxes } = parsed.data;
    const org = session.organizationId;
    if (new Set(boxes.map((b) => b.username)).size !== boxes.length)
      throw new HttpError('Cada caixa precisa de um endereço diferente.');
    await supplier();
    const plan = await requireMailbox(org, boxes.length);

    await withTransaction(async (tx) => {
      // Two clicks, or two people, never pass the limit of the plan.
      await tx.query('select 1 from organizations where id=$1 for update', [org]);
      const domain = await tx.query<{ used: number }>(
        `select (select count(*)::int from mailbox_orders o left join mailboxes m on m.id=o.mailbox_id
            where o.domain_id=d.id and (o.status in ('queued','creating')
              or o.status='done' and (m.archived_at is null or m.paid_until>now()))) used
         from mail_domains d where id=$1 and organization_id=$2 and status not in ('failed','removed')`,
        [domainId, org],
      );
      if (!domain.rows[0]) throw new HttpError('Escolha um domínio da lista.', 404);
      if (domain.rows[0].used + boxes.length > PER_DOMAIN)
        throw new HttpError(
          `Cada domínio aceita ${PER_DOMAIN} caixas, para proteger a reputação. Este já tem ${domain.rows[0].used}.`,
          409,
        );
      if (
        clientId &&
        !(await tx.query('select 1 from clients where id=$1 and organization_id=$2', [clientId, org]))
          .rowCount
      )
        throw new HttpError('Cliente inválido.', 404);
      // An address whose paid period ended can be bought again. The old order would hold its name.
      await tx.query(
        `update mailbox_orders o set status='cancelled',updated_at=now() from mailboxes m
         where m.id=o.mailbox_id and o.domain_id=$1 and o.status='done'
           and m.archived_at is not null and coalesce(m.paid_until,'-infinity')<now()`,
        [domainId],
      );
      const limit = plan.limits.mailboxes;
      const used = await mailboxSlots(org, (sql, params) => tx.query(sql, params) as never);
      if (limit !== null && used + boxes.length > limit)
        throw new HttpError('Outra contratação acabou de usar as vagas do seu plano.', 409);
      for (const b of boxes) {
        const added = await tx.query(
          `insert into mailbox_orders(organization_id,client_id,domain_id,first_name,last_name,username,created_by)
           select $1,$2,$3,$4,$5,$6,$7 where not exists(
             select 1 from mailboxes m join mail_domains d on d.id=$3
             where m.organization_id=$1 and lower(m.email)=$6||'@'||d.name and m.archived_at is null)
           on conflict do nothing returning id`,
          [org, clientId, domainId, b.firstName, b.lastName, b.username, session.userId],
        );
        if (!added.rowCount)
          throw new HttpError(`${b.username} já existe neste domínio. Escolha outro endereço.`, 409);
      }
    });
    return Response.json({ ok: true }, { status: 201 });
  } catch (e) {
    return handleApiError(e);
  }
}

/** Only before the purchase is sent. After that, the mailbox itself is cancelled. */
export async function DELETE(req: Request) {
  try {
    const session = await requireAdmin();
    const parsed = id.safeParse(new URL(req.url).searchParams.get('id'));
    const done = parsed.success
      ? await query(
          `update mailbox_orders set status='cancelled',updated_at=now()
           where id=$1 and organization_id=$2 and status='queued' and attempted_at is null and locked_at is null returning id`,
          [parsed.data, session.organizationId],
        )
      : null;
    if (!done?.rowCount)
      throw new HttpError(
        'A compra já começou. Quando a caixa aparecer na lista, você pode cancelar.',
        409,
      );
    return Response.json({ ok: true });
  } catch (e) {
    return handleApiError(e);
  }
}
