import { z } from 'zod';
import {
  getOverRoiAiStatusSummary,
  getOverRoiConfig,
  inboxKitAccount,
  inboxKitWorkspace,
  mailiveryPool,
  PLAN_LIMITS,
  platformKeys,
  query,
  savePlatformKeys,
  SupplierError,
  verifierCredits,
  type PlatformKeys,
} from '@overb2b/core';
import { insecureDefaults } from '@/lib/access';
import { handleApiError, HttpError } from '@/lib/auth';
import { adoptKeys, requireOperator } from '@/lib/platform';
import { maskSecret } from '@/lib/org-settings';

const services = ['inboxkit', 'mailivery', 'millionverifier', 'reoon'] as const;
type Service = (typeof services)[number];
const id = z.string().regex(/^[1-9]\d{0,17}$/);
const change = z.union([
  z.object({ service: z.enum(services), key: z.string().trim().max(400) }),
  z.object({ retry: id }),
  z.object({ release: id }),
]);

/** Talks to the service with the key. Throws when it is refused. */
async function check(
  service: Service,
  key: string,
): Promise<{ info: string | null; patch: PlatformKeys }> {
  const n = (value: number) => value.toLocaleString('pt-BR');
  switch (service) {
    case 'inboxkit': {
      const [account, workspace] = [await inboxKitAccount({ key }), await inboxKitWorkspace({ key })];
      if (!workspace) throw new HttpError('Crie um workspace na InboxKit e salve a chave de novo.');
      return {
        info: account.balance === null ? null : `Saldo de ${n(account.balance)} créditos`,
        patch: { inboxKitApiKey: key, inboxKitWorkspace: workspace },
      };
    }
    case 'mailivery': {
      const pool = await mailiveryPool(key);
      return {
        info: `${n(pool.used)} de ${n(pool.total)} e-mails por dia em uso`,
        patch: { mailiveryApiKey: key },
      };
    }
    default: {
      const credits = await verifierCredits(service, key);
      return {
        info: credits === null ? null : `${n(credits)} créditos`,
        patch: service === 'reoon' ? { reoonApiKey: key } : { millionVerifierApiKey: key },
      };
    }
  }
}
const refused = (e: unknown) =>
  e instanceof SupplierError
    ? [401, 403].includes(e.status)
    : e instanceof Error && e.message === 'KEY_REFUSED';

async function state(service: Service, key?: string) {
  if (!key) return { masked: '', state: 'empty', info: null };
  try {
    return { masked: maskSecret(key), state: 'ok', info: (await check(service, key)).info };
  } catch (e) {
    return { masked: maskSecret(key), state: refused(e) ? 'refused' : 'offline', info: null };
  }
}

export async function GET() {
  try {
    const session = await requireOperator();
    await adoptKeys(session);
    const keys = await platformKeys();
    const cfg = getOverRoiConfig();
    const [inboxkit, mailivery, millionverifier, reoon, ai, usage, organizations, mailboxes, orders] =
      await Promise.all([
        state('inboxkit', keys.inboxKitApiKey),
        state('mailivery', keys.mailiveryApiKey),
        state('millionverifier', keys.millionVerifierApiKey),
        state('reoon', keys.reoonApiKey),
        getOverRoiAiStatusSummary(),
        query(
          `select model, count(*)::int calls, coalesce(sum(cost_usd_micros),0)::float8/1000000 cost,
           coalesce(sum(charged_credits),0)::int credits
         from ai_usage_logs where created_at>=now()-interval '30 days' group by model order by cost desc, calls desc limit 12`,
        ),
        query(
          `select o.id, o.name, o.created_at, o.id=$1 own, o.plan_snapshot plan,
           case when o.validation_period=(o.plan_snapshot->>'period')::timestamptz then o.validation_used else 0 end validations,
           (select email from users where organization_id=o.id order by role='owner' desc, id limit 1) email,
           (select max(last_login_at) from users where organization_id=o.id) last_login_at,
           (select count(*)::int from mailboxes where organization_id=o.id and archived_at is null) mailboxes,
           (select count(*)::int from mailboxes where organization_id=o.id and archived_at is null and supplier_uid is not null) purchased,
           (select coalesce(sum(sent_total),0)::int from mailboxes where organization_id=o.id) sent,
           (select coalesce(sum(cost_usd_micros),0)::float8/1000000 from ai_usage_logs
             where organization_id=o.id and created_at>=now()-interval '30 days') ai_cost
         from organizations o order by own desc, o.created_at desc limit 200`,
          [session.organizationId],
        ),
        query(
          `select m.id, o.name organization, m.email, m.status, m.last_error, m.warmup_error, m.sent_today,
           m.daily_limit, m.dns_score, m.warmup_score, m.warmup_mode, m.managed, m.supplier_uid is not null purchased,
           greatest(1, extract(day from now()-m.warmup_started_at)::int+1) warmup_day, m.archived_at is not null archived
         from mailboxes m join organizations o on o.id=m.organization_id
         where (m.managed or m.warmup_mode='external') and (m.archived_at is null
           or m.supplier_uid is not null and m.supplier_cancelled_at is null)
         order by (m.last_error is not null or m.warmup_error is not null) desc, o.name, m.email limit 500`,
        ),
        query(
          `select q.id, o.name organization, q.username||'@'||d.name email, q.status, q.detail, d.status domain_status,
           q.updated_at
         from mailbox_orders q join organizations o on o.id=q.organization_id join mail_domains d on d.id=q.domain_id
         where q.status in ('queued','creating') or q.status='failed' and q.updated_at>now()-interval '7 days'
         order by q.status='failed' desc, q.id limit 200`,
        ),
      ]);
    return Response.json(
      {
        insecure: insecureDefaults(),
        services: { inboxkit, mailivery, millionverifier, reoon },
        plansUrl: cfg.idUrl + '/admin/planos',
        limitsUrl: cfg.idUrl + '/admin/produtos/' + cfg.productSlug + '#limites',
        limitKeys: PLAN_LIMITS,
        ai: {
          engine: ai.activeEngine,
          provider: ai.activeProvider,
          modelFast: ai.modelFast,
          modelCopy: ai.modelCopy,
          charging: ai.entitlementsEnabled,
          usage: usage.rows,
        },
        organizations: organizations.rows,
        mailboxes: mailboxes.rows,
        orders: orders.rows,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (e) {
    return handleApiError(e);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireOperator();
    const parsed = change.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError('Confira os valores informados.');
    const d = parsed.data;
    if ('retry' in d) {
      // `attempted_at` stays: the worker looks for a purchase already made before paying again.
      const done = await query(
        `update mailbox_orders o set status=case when supplier_uid is null then 'queued' else 'creating' end,
           next_try_at=now(),locked_at=null,detail=null,message=null,updated_at=now()
         where id=$1 and status in ('failed','queued','creating')
           and not exists(select 1 from mailbox_orders x where x.domain_id=o.domain_id and x.username=o.username
             and x.id<>o.id and x.status not in ('failed','cancelled')) returning id`,
        [d.retry],
      );
      if (!done.rowCount) throw new HttpError('Este pedido já mudou. Atualize a página.', 409);
      return Response.json({ ok: true });
    }
    if ('release' in d) {
      const done = await query(
        "update mailboxes set status='ready',updated_at=now() where id=$1 and status='warming' and archived_at is null returning id",
        [d.release],
      );
      if (!done.rowCount) throw new HttpError('Esta caixa não está aquecendo.', 409);
      return Response.json({ ok: true });
    }
    let patch: PlatformKeys = {
      inboxkit: { inboxKitApiKey: '', inboxKitWorkspace: '' },
      mailivery: { mailiveryApiKey: '' },
      millionverifier: { millionVerifierApiKey: '' },
      reoon: { reoonApiKey: '' },
    }[d.service];
    if (d.key)
      try {
        patch = (await check(d.service, d.key)).patch;
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(
          refused(e)
            ? 'O serviço recusou esta chave. Confira e cole de novo.'
            : 'Não foi possível conferir a chave agora. Tente de novo em instantes.',
        );
      }
    await savePlatformKeys(session.userId, patch);
    return Response.json({ ok: true });
  } catch (e) {
    return handleApiError(e);
  }
}
