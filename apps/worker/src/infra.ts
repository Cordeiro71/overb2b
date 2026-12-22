import {
  decryptJson,
  inboxKitBuy,
  inboxKitCancel,
  inboxKitCheckNameservers,
  inboxKitCredentials,
  inboxKitDomains,
  inboxKitFailure,
  inboxKitMailboxes,
  mailboxSlots,
  mailiveryConnect,
  mailiveryFind,
  mailiveryMetrics,
  mailiveryPool,
  mailiveryRemove,
  mailiverySwitch,
  organizationPlan,
  platformKeys,
  query,
  saveMailbox,
  SupplierError,
  type InboxKitAccess,
  type MailboxCredentials,
} from '@overb2b/core';

const WARMUP_PER_DAY = 20;
const WARMUP_MINIMUM = 5;
const DAILY_LIMIT = 15;
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 400);
const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());

// Accounts OverRoi ID does not answer about must not take the place of the others in every round.
const tried = new Map<string, number>();

/** Plans change in OverRoi ID. Without this, a campaign would keep sending after the plan ended. */
export async function refreshPlans(limit = 20): Promise<void> {
  const { rows } = await query<{ id: string }>(
    `select id from organizations o
     where (plan_checked_at is null or plan_checked_at<now()-interval '30 minutes')
       and id<>all($2::bigint[])
       and (exists(select 1 from mailboxes where organization_id=o.id and archived_at is null)
         or exists(select 1 from mailbox_orders where organization_id=o.id and status in ('queued','creating')))
     order by plan_checked_at nulls first limit $1`,
    [limit, [...tried].filter(([, at]) => at > Date.now() - 30 * 60_000).map(([id]) => id)],
  );
  for (const { id } of rows) {
    tried.set(id, Date.now());
    await organizationPlan(id, 'fresh');
  }
  // OverRoi ID did not answer about this account for a week. The last answer is too old to keep sending.
  await query(
    `update organizations set plan_active=false where plan_active and plan_checked_at<now()-interval '7 days'
       and owner_overroi_sub is not null`,
  );
}

/* ---- Domains ---- */

const DOMAIN_STATUS: Record<string, 'active' | 'waiting_dns' | 'preparing' | 'expired' | 'failed'> = {
  active: 'active',
  not_connected: 'waiting_dns',
  waiting_for_dns_propagation: 'waiting_dns',
  expired_propagation: 'expired',
  pending_payment: 'preparing',
  payment_processing: 'preparing',
  registration_in_progress: 'preparing',
  dns_setup_pending: 'preparing',
};

export async function syncDomains(access: InboxKitAccess): Promise<void> {
  const { rows } = await query<{
    id: string;
    name: string;
    source: string;
    supplier_uid: string | null;
    status: string;
  }>(
    `select id,name,source,supplier_uid,status from mail_domains where status in ('waiting_dns','preparing')
     order by checked_at nulls first limit 50`,
  );
  if (!rows.length) return;
  const waiting = rows.filter((d) => d.status === 'waiting_dns').map((d) => d.name);
  if (waiting.length) await inboxKitCheckNameservers(access, waiting).catch(() => {});
  const known = rows.filter((d) => d.supplier_uid);
  const found = known.length
    ? await inboxKitDomains(access, { uids: known.map((d) => d.supplier_uid!) })
    : [];
  for (const domain of rows) {
    let match = found.find((f) => f.uid === domain.supplier_uid);
    // The answer of the purchase was lost. The name tells whether it went through.
    if (!domain.supplier_uid)
      match = (await inboxKitDomains(access, { keywords: domain.name })).find(
        (f) => f.name === domain.name,
      );
    // A state we do not know yet is not a failure.
    let status = match
      ? (DOMAIN_STATUS[match.status] ??
        (/fail|cancel|delet|reject|suspend|expired/.test(match.status) ? 'failed' : 'preparing'))
      : null;
    // Only a domain bought somewhere else asks the person to change the nameservers.
    if (domain.source !== 'nameservers' && status === 'waiting_dns') status = 'preparing';
    if (domain.source !== 'nameservers' && status === 'expired') status = 'failed';
    await query(
      `update mail_domains set checked_at=now(),
         supplier_uid=coalesce(supplier_uid,$2),
         status=case when $3::text is not null then $3
           when supplier_uid is null and created_at<now()-interval '1 hour' then 'failed' else status end,
         nameservers=case when $4::text[]<>'{}' then $4 else nameservers end,
         error=case when $3='failed' then $5 else null end
       where id=$1 and status in ('waiting_dns','preparing')`,
      [domain.id, match?.uid ?? null, status, match?.nameservers ?? [], match?.status ?? null],
    );
  }
}

/* ---- Purchases ---- */

type Order = {
  id: string;
  organization_id: string;
  client_id: string | null;
  first_name: string;
  last_name: string;
  username: string;
  domain: string;
  supplier_uid: string | null;
  attempted_at: string | null;
  attempt_age: string | null;
};
const WAITING = 'Sua caixa está na fila de preparação.';

/** One worker handles an order at a time. A lock left by a crash expires. */
async function claimOrders(status: 'queued' | 'creating', limit: number): Promise<Order[]> {
  const { rows } = await query<Order>(
    `update mailbox_orders o set locked_at=now() from mail_domains d
     where d.id=o.domain_id and o.id in (
       select x.id from mailbox_orders x join mail_domains y on y.id=x.domain_id
       where x.status=$1 and y.status='active' and x.next_try_at<=now()
         and (x.locked_at is null or x.locked_at<now()-interval '10 minutes')
       order by x.id limit $2 for update of x skip locked)
     returning o.id,o.organization_id,o.client_id,o.first_name,o.last_name,o.username,o.supplier_uid,o.attempted_at,
       extract(epoch from now()-o.attempted_at) attempt_age,d.name domain`,
    [status, limit],
  );
  return rows;
}
const later = (id: string, minutes: number, detail: string | null, message: string | null = WAITING) =>
  query(
    `update mailbox_orders set locked_at=null,next_try_at=now()+$2*interval '1 minute',detail=$3,message=$4,
       updated_at=now() where id=$1`,
    [id, minutes, detail, message],
  );
const fail = (id: string, message: string, detail: string | null) =>
  query(
    "update mailbox_orders set status='failed',locked_at=null,message=$2,detail=$3,updated_at=now() where id=$1",
    [id, message, detail],
  );
const bought = (id: string, uid: string) =>
  query(
    `update mailbox_orders set status='creating',supplier_uid=$2,locked_at=null,next_try_at=now()+interval '2 minutes',
       message='Criando a caixa e configurando o domínio.',detail=null,updated_at=now() where id=$1`,
    [id, uid],
  );

export async function placeOrders(access: InboxKitAccess): Promise<void> {
  await query(
    `update mailbox_orders o set status='failed',message='O domínio não pôde ser ativado.',updated_at=now()
     from mail_domains d where d.id=o.domain_id and o.status='queued' and d.status in ('failed','removed')`,
  );
  for (const order of await claimOrders('queued', 10)) {
    let buying = false;
    try {
      if (order.attempted_at) {
        // A purchase was sent and its answer was lost. Look for the mailbox before paying again.
        const found = (await inboxKitMailboxes(access, { domain: order.domain })).find(
          (m) =>
            m.username === order.username && !['cancelled', 'deleted', 'archived'].includes(m.status),
        );
        if (found) {
          await bought(order.id, found.uid);
          continue;
        }
        if (Number(order.attempt_age) < 15 * 60) {
          await later(order.id, 5, 'Compra sem resposta. Conferindo antes de repetir.');
          continue;
        }
      }
      const plan = await organizationPlan(order.organization_id, 'fresh');
      if (plan.state === 'unavailable') {
        await later(order.id, 10, 'O OverRoi ID não respondeu.');
        continue;
      }
      const limit = plan.limits.mailboxes;
      if (
        plan.state !== 'active' ||
        (limit !== null && (await mailboxSlots(order.organization_id)) > limit)
      ) {
        await fail(order.id, 'Seu plano atual não inclui esta caixa.', null);
        continue;
      }
      // Saved before paying: after a crash, the next round looks for the mailbox instead of buying again.
      const mine = await query(
        `update mailbox_orders set attempted_at=now() where id=$1 and status='queued'
           and date_trunc('milliseconds',attempted_at) is not distinct from $2::timestamptz returning id`,
        [order.id, order.attempted_at],
      );
      // Another worker took this order after the lock expired.
      if (!mine.rowCount) continue;
      buying = true;
      const uid = await inboxKitBuy(access, {
        first_name: order.first_name,
        last_name: order.last_name,
        username: order.username,
        domain_name: order.domain,
      });
      await bought(order.id, uid);
    } catch (e) {
      const status = e instanceof SupplierError ? e.status : 0;
      const refused = e instanceof SupplierError && !e.uncertain;
      // A refusal of the purchase is an answer: nothing was bought. A refusal of the search says nothing about it.
      if (refused && buying) await query('update mailbox_orders set attempted_at=null where id=$1', [order.id]);
      // Balance, key and rate problems belong to the operator. The customer only waits.
      if (!refused || !buying || [401, 402, 403, 404, 429].includes(status))
        await later(order.id, status === 429 ? 2 : refused ? 15 : 5, reason(e));
      else
        await fail(
          order.id,
          'Não foi possível criar esta caixa. Confira o endereço ou tente outro.',
          reason(e),
        );
    }
  }
}

const BROKEN = ['failed', 'cancelled', 'deleted', 'suspended', 'archived', 'inactive', 'renewal_failed'];

export async function followOrders(access: InboxKitAccess, externalWarmup: boolean): Promise<void> {
  const orders = await claimOrders('creating', 25);
  if (!orders.length) return;
  let found: Awaited<ReturnType<typeof inboxKitMailboxes>>;
  try {
    found = await inboxKitMailboxes(access, { uids: orders.map((o) => o.supplier_uid!) });
  } catch (e) {
    for (const o of orders) await later(o.id, 5, reason(e), 'Criando a caixa e configurando o domínio.');
    return;
  }
  for (const order of orders) {
    const progress = 'Criando a caixa e configurando o domínio.';
    try {
      const box = found.find((m) => m.uid === order.supplier_uid);
      if (box && BROKEN.includes(box.status)) {
        const why = await inboxKitFailure(access, box.uid).catch(() => null);
        await fail(
          order.id,
          why?.code === 'DOMAIN_IN_USE_GOOGLE'
            ? 'Este domínio já está em uso em outra conta Google.'
            : 'Não foi possível criar esta caixa. O suporte já foi avisado.',
          [box.status, why?.code, why?.message].filter(Boolean).join(' · '),
        );
        continue;
      }
      if (box?.status !== 'active') {
        await later(order.id, 2, box ? null : 'O fornecedor ainda não lista esta caixa.', progress);
        continue;
      }
      const password = await inboxKitCredentials(access, box.uid);
      if (!password) {
        await later(order.id, 3, 'Caixa ativa sem senha de app.', progress);
        continue;
      }
      await finish(order, password, externalWarmup);
    } catch (e) {
      await later(order.id, 5, reason(e), progress);
    }
  }
}

async function finish(order: Order, password: string, externalWarmup: boolean) {
  const email = order.username + '@' + order.domain;
  const credentials: MailboxCredentials = {
    smtpHost: 'smtp.gmail.com',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
    username: email,
    password,
  };
  const saved = await saveMailbox({
    organizationId: order.organization_id,
    clientId: order.client_id,
    email,
    displayName: order.first_name + ' ' + order.last_name,
    provider: 'google',
    credentials,
    dailyLimit: DAILY_LIMIT,
    ready: false,
    warmupMode: externalWarmup ? 'external' : 'native',
    warmupDailyTarget: WARMUP_PER_DAY,
    warmupRampPerDay: 2,
    managed: true,
    supplierUid: order.supplier_uid,
  });
  // A crash between the two steps leaves the mailbox saved. It is found by the purchase.
  const id =
    saved?.id ??
    (await query<{ id: string }>('select id from mailboxes where supplier_uid=$1', [order.supplier_uid]))
      .rows[0]?.id;
  if (!id) {
    await fail(
      order.id,
      'Este endereço já estava conectado. Fale com o suporte.',
      'Endereço em uso por outra caixa.',
    );
    return;
  }
  await query(
    `update mailbox_orders set status='done',mailbox_id=$2,locked_at=null,message=null,detail=null,updated_at=now()
     where id=$1`,
    [order.id, id],
  );
}

/** A removed mailbox is cancelled at the supplier, otherwise it would be charged every month. */
export async function cancelRemoved(access: InboxKitAccess): Promise<void> {
  const { rows } = await query<{ id: string; supplier_uid: string }>(
    `select id,supplier_uid from mailboxes
     where archived_at is not null and supplier_uid is not null and supplier_cancelled_at is null
     order by random() limit 20`,
  );
  for (const box of rows) {
    try {
      const until = await inboxKitCancel(access, box.supplier_uid);
      await query(
        'update mailboxes set supplier_cancelled_at=now(),paid_until=coalesce($2::timestamptz,paid_until) where id=$1',
        [box.id, until],
      );
    } catch (e) {
      // The supplier does not know this mailbox any more. There is nothing left to cancel.
      if (e instanceof SupplierError && e.status === 404) {
        await query('update mailboxes set supplier_cancelled_at=now(),warmup_error=null where id=$1', [box.id]);
        continue;
      }
      console.error(`[Caixas] Cancelamento da caixa ${box.id} falhou:`, reason(e));
      await query('update mailboxes set warmup_error=$2 where id=$1', [
        box.id,
        'Cancelamento: ' + reason(e),
      ]);
    }
  }
}

/* ---- Warmup ---- */

type WarmBox = {
  id: string;
  email: string;
  display_name: string;
  credentials_enc: string;
  status: string;
  warmup_ref: string | null;
  warmup_filter: string | null;
  warmup_state: string | null;
  wanted: boolean;
  due: boolean;
};

export async function syncWarmup(key: string): Promise<void> {
  // Gone or moved to another mode. Frees the messages it was using.
  const gone = await query<{ id: string; warmup_ref: string }>(
    `select id,warmup_ref from mailboxes
     where warmup_ref is not null and (archived_at is not null or warmup_mode<>'external') limit 20`,
  );
  for (const box of gone.rows) {
    try {
      await mailiveryRemove(key, box.warmup_ref);
      await query(
        'update mailboxes set warmup_ref=null,warmup_filter=null,warmup_state=null where id=$1',
        [box.id],
      );
    } catch (e) {
      console.error(`[Aquecimento] Remoção da caixa ${box.id} falhou:`, reason(e));
    }
  }

  const { rows } = await query<WarmBox>(
    `select m.id,m.email,m.display_name,m.credentials_enc,m.status,m.warmup_ref,m.warmup_filter,m.warmup_state,
       m.warmup_enabled and m.status in ('warming','ready','active') and o.plan_active
         and coalesce(o.overroi_account_status,'active')<>'blocked' wanted,
       m.warmup_checked_at is null or m.warmup_checked_at<now()-case when m.warmup_error is not null
         then interval '15 minutes' else interval '3 hours' end due
     from mailboxes m join organizations o on o.id=m.organization_id
     where m.warmup_mode='external' and m.archived_at is null
     order by m.warmup_checked_at nulls first,m.id limit 100`,
  );
  let available: number | null = null;
  for (const box of rows) {
    const note = (error: string | null) =>
      query('update mailboxes set warmup_error=$2,warmup_checked_at=now() where id=$1', [box.id, error]);
    try {
      if (!box.warmup_ref) {
        if (!box.wanted || !box.due) continue;
        available ??= (await mailiveryPool(key)).available;
        const perDay = Math.min(WARMUP_PER_DAY, available);
        // It may already be there from an attempt whose answer was lost.
        let account = await mailiveryFind(key, box.email);
        if (!account) {
          if (perDay < WARMUP_MINIMUM) {
            await note('O limite diário de aquecimento acabou. Aumente o plano do serviço.');
            continue;
          }
          const credentials = decryptJson<MailboxCredentials>(box.credentials_enc);
          const id = await mailiveryConnect(key, {
            email: box.email,
            name: box.display_name,
            credentials,
            perDay,
          });
          available -= perDay;
          account = (await mailiveryFind(key, box.email)) ?? { id, filter: null, status: null };
        }
        await query(
          `update mailboxes set warmup_ref=$2,warmup_filter=$3,warmup_daily_target=$4 where id=$1`,
          [box.id, account.id, account.filter, Math.max(perDay, WARMUP_MINIMUM)],
        );
        await mailiverySwitch(key, account.id, 'start');
        // The two weeks of preparation count from here.
        await query(
          `update mailboxes set warmup_state='active',warmup_error=null,warmup_checked_at=now(),
             warmup_started_at=case when status='warming' then now() else warmup_started_at end where id=$1`,
          [box.id],
        );
        continue;
      }
      if (box.wanted && box.warmup_state !== 'active' && (box.due || box.warmup_state === 'paused')) {
        await mailiverySwitch(key, box.warmup_ref, box.warmup_state === 'paused' ? 'resume' : 'start');
        await query(
          `update mailboxes set warmup_started_at=case when status='warming' and warmup_state is null then now()
             else warmup_started_at end,warmup_state='active',warmup_error=null where id=$1`,
          [box.id],
        );
      } else if (!box.wanted && box.warmup_state === 'active') {
        await mailiverySwitch(key, box.warmup_ref, 'pause');
        await query("update mailboxes set warmup_state='paused',warmup_error=null where id=$1", [box.id]);
      }
      if (!box.due || !box.wanted) continue;
      const metrics = await mailiveryMetrics(key, box.warmup_ref, today());
      const filter = box.warmup_filter ?? (await mailiveryFind(key, box.email))?.filter ?? null;
      await query(
        `update mailboxes set warmup_score=$2,warmup_sent_today=$3,warmup_filter=$4,warmup_error=null,
           warmup_checked_at=now() where id=$1`,
        [box.id, metrics.score, metrics.sentToday, filter],
      );
    } catch (e) {
      await note(reason(e));
      // The key was refused. The other mailboxes would get the same answer.
      if (e instanceof SupplierError && e.status === 401) break;
    }
  }
}

/** Buys, connects, warms up and cancels mailboxes. Each part fails alone. */
export async function infraTick(): Promise<void> {
  const part = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (e) {
      console.error(`[${name}]`, reason(e));
    }
  };
  await part('Planos', () => refreshPlans());
  if (String(process.env.DRY_RUN_MODE || '').toLowerCase() === 'true') return;
  const keys = await platformKeys();
  if (keys.inboxKitApiKey) {
    const access = { key: keys.inboxKitApiKey, workspace: keys.inboxKitWorkspace };
    await part('Domínios', () => syncDomains(access));
    await part('Caixas', () => placeOrders(access));
    await part('Caixas', () => followOrders(access, Boolean(keys.mailiveryApiKey)));
    await part('Caixas', () => cancelRemoved(access));
  }
  if (keys.mailiveryApiKey) await part('Aquecimento', () => syncWarmup(keys.mailiveryApiKey!));
}
