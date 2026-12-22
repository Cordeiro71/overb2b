import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

// The services answer from memory. Nothing here reaches the internet or spends money.
process.env.OVERROI_ID_URL = 'https://id.test';
process.env.OVERROI_ID_CLIENT_ID = 'overb2b';
process.env.OVERROI_ID_CLIENT_SECRET = 'segredo-de-teste-1234567890123456';
process.env.DRY_RUN_MODE = 'false';

const id = { plans: {}, down: false };
const kit = { balance: 100, domains: {}, boxes: {}, buys: 0, cancels: [], next: null };
const warm = { pool: 200, boxes: {}, metrics: {}, calls: [], badPassword: false };
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.host === 'id.test') {
    if (id.down) throw new TypeError('fetch failed');
    const sub = url.searchParams.get('sub');
    const plan = id.plans[sub];
    if (plan === 'admin') return json({ sub, admin: true, entitlements: {} });
    return json({
      sub,
      admin: false,
      entitlements: {
        overb2b: {
          active: true,
          credits: 0,
          features: {},
          limits: plan || {},
          period: { start: '2026-12-01T00:00:00.000Z', end: '2027-01-01T00:00:00.000Z' },
          plans: [
            { plan: 'p', name: 'Pro', status: 'active', until: '2027-01-01T00:00:00Z', renews: true },
          ],
        },
      },
    });
  }
  if (url.host === 'api.inboxkit.com') {
    const body = init.body ? JSON.parse(init.body) : {};
    const path = url.pathname.replace('/v1/api', '');
    if (path === '/domains/nameservers/check-propagation') return json({ error: false, result: [] });
    if (path === '/domains/list')
      return json({
        domains: Object.values(kit.domains).filter((d) =>
          body.uids ? body.uids.includes(d.uid) : d.name === body.keywords,
        ),
      });
    if (path === '/mailboxes/list' && kit.searchRefused)
      return json({ error: true, message: 'Forbidden' }, 403);
    if (path === '/mailboxes/list')
      return json({
        mailboxes: Object.values(kit.boxes).filter((b) =>
          body.uids ? body.uids.includes(b.uid) : b.domain === body.domain,
        ),
      });
    if (path === '/mailboxes/buy') {
      const behaviour = kit.next;
      kit.next = null;
      if (behaviour === 'empty-wallet')
        return json({ error: true, message: 'Insufficient wallet balance' }, 402);
      if (behaviour === 'taken') return json({ error: true, message: 'Username already exists' }, 400);
      if (behaviour === 'offline') throw new TypeError('fetch failed');
      assert.equal(body.use_wallet_balance, true);
      const [box] = body.mailboxes;
      kit.buys += 1;
      const uid = randomUUID();
      kit.boxes[uid] = { uid, username: box.username, domain: box.domain_name, status: 'scheduled' };
      if (behaviour === 'lost-answer') throw new TypeError('socket closed');
      return json({ mailboxes: [kit.boxes[uid]] });
    }
    if (path === '/mailboxes/show-credentials') return json({ app_password: 'abcd efgh ijkl mnop' });
    if (path === '/mailboxes/failure-reason')
      return json({ data: { failure_code: 'DOMAIN_IN_USE_GOOGLE', failure_message: 'In use' } });
    if (path === '/mailboxes/cancel') {
      kit.cancels.push(...body.uids);
      return json({
        data: { scheduled: [{ uid: body.uids[0], scheduled_date: '2099-01-01T00:00:00Z' }] },
      });
    }
  }
  if (url.host === 'app.mailivery.io') {
    const path = url.pathname.replace('/api/v1', '');
    warm.calls.push(init.method + ' ' + path);
    if (path === '/account/limits')
      return json({
        data: { email_per_day: { total: 200, used: 200 - warm.pool, available: warm.pool } },
      });
    const email = path.match(/^\/campaigns\/email\/(.+)$/);
    if (email) {
      const box = warm.boxes[decodeURIComponent(email[1])];
      return box ? json({ data: box }) : json({ code: 'CAMPAIGN_NOT_FOUND' }, 404);
    }
    if (path === '/campaigns/gmail') {
      if (warm.badPassword) return json({ code: 'VALIDATION_CREDENTIALS_ERROR', message: '535' }, 400);
      const form = init.body;
      assert.equal(form.get('app_password'), 'abcdefghijklmnop');
      warm.pool -= Number(form.get('email_per_day'));
      const box = { id: Object.keys(warm.boxes).length + 1, filter_id: '#8WY', status_code: 'paused' };
      warm.boxes[form.get('email')] = box;
      return json({ data: { id: box.id } });
    }
    const campaign = path.match(/^\/campaigns\/(\d+)(?:\/(.+))?$/);
    if (campaign) {
      const [email] = Object.entries(warm.boxes).find(([, b]) => String(b.id) === campaign[1]) || [];
      if (init.method === 'DELETE') {
        delete warm.boxes[email];
        return json({ code: 'CAMPAIGN_DELETED' });
      }
      if (campaign[2] === 'get-metrics') return json({ data: warm.metrics });
      return json({ code: 'OK' });
    }
  }
  throw new Error('Chamada inesperada: ' + init.method + ' ' + url);
};

const core = await import('@overb2b/core');
const {
  archiveMailbox,
  closePool,
  mailboxSlots,
  organizationPlan,
  query,
  readWarmupMetrics,
  savePlatformKeys,
} = core;
const { infraTick } = await import('../dist/infra.js');
const { runMailboxMaintenance } = await import('../dist/campaign-scheduler.js');

test('warmup metrics ignore old days and small samples', () => {
  const day = (inbox, spam) => ({ 'Warm Up': { Total: inbox + spam, 'landed In': { inbox, spam } } });
  assert.deepEqual(readWarmupMetrics({ '2026-12-16': day(2, 1) }, '2026-12-16'), {
    sentToday: 3,
    score: null,
  });
  assert.deepEqual(
    readWarmupMetrics(
      { '2026-11-01': day(0, 50), '2026-12-10': day(9, 0), '2026-12-16': day(0, 1) },
      '2026-12-16',
    ),
    { sentToday: 1, score: 90 },
  );
});

test('warmup messages are told apart by the code of the mailbox', () => {
  const is = core.isWarmupMessage;
  assert.ok(is('Oi, tudo bem?\n\nJohn\n#8WY', '#8WY'));
  assert.ok(is('Thanks (#8WY).', '#8WY'));
  assert.ok(!is('O pedido #8WY5 chegou', '#8WY'));
  assert.ok(!is('Tenho interesse, me liga', '#8WY'));
  assert.ok(!is('Tenho interesse', null));
});

test('mailboxes bought in the app', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const schema = 'infra_' + randomUUID().replaceAll('-', '');
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = url.toString();
  await query('create schema ' + schema);
  t.after(async () => {
    try {
      await query('drop schema ' + schema + ' cascade');
    } finally {
      await closePool();
    }
  });
  await core.runMigrations();

  const one = async (sql, args) => (await query(sql, args)).rows[0];
  const org = async (sub, limits) => {
    id.plans[sub] = limits;
    return (
      await one('insert into organizations(name,slug,owner_overroi_sub) values($1,$1,$1) returning id', [
        sub,
      ])
    ).id;
  };
  const now = () =>
    query(
      "update mailbox_orders set next_try_at=now(),locked_at=null where status in ('queued','creating')",
    );
  const order = async (orgId, domainId, username) =>
    (
      await one(
        `insert into mailbox_orders(organization_id,domain_id,first_name,last_name,username)
         values($1,$2,'Ana','Souza',$3) returning id`,
        [orgId, domainId, username],
      )
    ).id;
  const read = (orderId) => one('select * from mailbox_orders where id=$1', [orderId]);

  const customer = await org('cliente', { max_mailboxes: 3, validations_per_month: 100 });
  const user = (
    await one(
      "insert into users(organization_id,email,name,password_hash,role) values($1,'a@a.com','A','x','owner') returning id",
      [customer],
    )
  ).id;
  await savePlatformKeys(user, { inboxKitApiKey: 'k', inboxKitWorkspace: 'w', mailiveryApiKey: 'm' });

  await t.test('limits come from OverRoi ID and survive a failure there', async () => {
    const plan = await organizationPlan(customer, 'fresh');
    assert.deepEqual(
      [plan.state, plan.name, plan.limits.mailboxes, plan.limits.validations, plan.limits.users],
      ['active', 'Pro', 3, 100, 0],
    );
    assert.equal(plan.period, '2026-12-01T00:00:00.000Z');
    assert.equal((await organizationPlan(await org('dono', 'admin'), 'fresh')).limits.mailboxes, null);
    const free = await org('gratis', {});
    assert.equal((await organizationPlan(free, 'fresh')).state, 'none');
    assert.equal(
      (await one('select plan_active from organizations where id=$1', [free])).plan_active,
      false,
    );
    const loose = (await one("insert into organizations(name,slug) values('solta','solta') returning id"))
      .id;
    assert.equal((await organizationPlan(loose)).state, 'unlinked');
    id.down = true;
    assert.equal((await organizationPlan(customer, 'fresh')).limits.mailboxes, 3);
    assert.equal((await organizationPlan(await org('nova', {}), 'fresh')).state, 'unavailable');
    id.down = false;
  });

  await t.test('only a domain bought elsewhere asks for new nameservers', async () => {
    kit.domains.c1 = {
      uid: 'c1',
      name: 'cf.com',
      status: 'waiting_for_dns_propagation',
      nameservers: [],
    };
    const { id: row } = await one(
      "insert into mail_domains(organization_id,name,source,supplier_uid) values($1,'cf.com','cloudflare','c1') returning id",
      [customer],
    );
    await infraTick();
    assert.equal((await one('select status from mail_domains where id=$1', [row])).status, 'preparing');
    // The answer of the registration was lost. The name finds it.
    kit.domains.b1 = { uid: 'b1', name: 'comprado.com', status: 'active', nameservers: [] };
    const { id: lost } = await one(
      "insert into mail_domains(organization_id,name,source) values($1,'comprado.com','bought') returning id",
      [customer],
    );
    await infraTick();
    const found = await one('select status,supplier_uid from mail_domains where id=$1', [lost]);
    assert.deepEqual([found.status, found.supplier_uid], ['active', 'b1']);
  });

  const domain = (
    await one(
      "insert into mail_domains(organization_id,name,source,status,supplier_uid) values($1,'contato.com.br','nameservers','waiting_dns','d1') returning id",
      [customer],
    )
  ).id;
  const ana = await order(customer, domain, 'ana.souza');

  await t.test('waits for the domain, buys once and connects by itself', async () => {
    kit.domains.d1 = {
      uid: 'd1',
      name: 'contato.com.br',
      status: 'not_connected',
      nameservers: ['a.ns', 'b.ns'],
    };
    await infraTick();
    assert.equal(kit.buys, 0);
    assert.deepEqual(
      (await one('select nameservers from mail_domains where id=$1', [domain])).nameservers,
      ['a.ns', 'b.ns'],
    );

    kit.domains.d1.status = 'active';
    await infraTick();
    assert.equal(kit.buys, 1);
    const bought = await read(ana);
    assert.equal(bought.status, 'creating');
    await now();
    await infraTick();
    assert.equal((await read(ana)).status, 'creating', 'still being created');

    kit.boxes[bought.supplier_uid].status = 'active';
    await now();
    await infraTick();
    const done = await read(ana);
    assert.equal(done.status, 'done');
    const box = await one('select * from mailboxes where id=$1', [done.mailbox_id]);
    assert.deepEqual(
      [
        box.email,
        box.status,
        box.managed,
        box.warmup_mode,
        box.warmup_state,
        box.warmup_filter,
        box.daily_limit,
      ],
      ['ana.souza@contato.com.br', 'warming', true, 'external', 'active', '#8WY', 15],
    );
    assert.equal(core.decryptJson(box.credentials_enc).password, 'abcdefghijklmnop');
    assert.ok(warm.calls.includes('PATCH /campaigns/1/start-warmup'));
    await now();
    await infraTick();
    assert.equal(kit.buys, 1);
  });

  await t.test('a lost answer never buys twice', async () => {
    const bia = await order(customer, domain, 'bia.lima');
    kit.next = 'lost-answer';
    await infraTick();
    assert.equal(kit.buys, 2);
    assert.equal((await read(bia)).status, 'queued');
    // A refused search says nothing about the purchase.
    kit.searchRefused = true;
    await now();
    await infraTick();
    kit.searchRefused = false;
    assert.ok((await read(bia)).attempted_at, 'the purchase is still remembered');
    await now();
    await infraTick();
    assert.equal(kit.buys, 2, 'found instead of bought again');
    assert.equal((await read(bia)).status, 'creating');
    const uid = (await read(bia)).supplier_uid;
    kit.boxes[uid].status = 'failed';
    await now();
    await infraTick();
    const failed = await read(bia);
    assert.equal(failed.status, 'failed');
    assert.match(failed.message, /outra conta Google/);
    assert.doesNotMatch(failed.message, /InboxKit/i);
  });

  await t.test('no answer and no mailbox: waits before paying again', async () => {
    const caio = await order(customer, domain, 'caio');
    kit.next = 'offline';
    await infraTick();
    await now();
    await infraTick();
    assert.equal(kit.buys, 2);
    await query("update mailbox_orders set attempted_at=now()-interval '20 minutes' where id=$1", [caio]);
    await now();
    await infraTick();
    assert.equal(kit.buys, 3);
    assert.equal((await read(caio)).status, 'creating');
  });

  await t.test('empty wallet waits, a refused address fails, and the plan is the limit', async () => {
    const dani = await order(customer, domain, 'dani');
    kit.next = 'empty-wallet';
    await infraTick();
    let row = await read(dani);
    assert.equal(row.status, 'queued');
    assert.match(row.detail, /wallet/);
    assert.doesNotMatch(row.message, /InboxKit|wallet|saldo/i);
    kit.next = 'taken';
    await now();
    await infraTick();
    row = await read(dani);
    assert.equal(row.status, 'failed');
    // ana (done) + caio (creating) take two of three places.
    await order(customer, domain, 'eva');
    const fabio = await order(customer, domain, 'fabio');
    const before = kit.buys;
    assert.equal(await mailboxSlots(customer), 4);
    await infraTick();
    const after = await query(
      "select username,status from mailbox_orders where username in ('eva','fabio') order by 1",
    );
    assert.equal(kit.buys - before, 1, 'only what the plan covers is bought');
    assert.equal(after.rows.filter((r) => r.status === 'failed').length, 1);
    assert.ok(await read(fabio));
  });

  await t.test('warmup measures, releases after 14 days and stops with the plan', async () => {
    const box = await one("select id from mailboxes where email='ana.souza@contato.com.br'");
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    const set = (inbox, spam) => {
      warm.metrics = { [today]: { 'Warm Up': { Total: inbox + spam, 'landed In': { inbox, spam } } } };
      return query('update mailboxes set warmup_checked_at=null where id=$1', [box.id]);
    };
    const status = async () => one('select * from mailboxes where id=$1', [box.id]);
    await query("update mailboxes set warmup_started_at=now()-interval '15 days' where id=$1", [box.id]);
    await runMailboxMaintenance();
    assert.equal((await status()).status, 'warming', 'never released without a measure');
    await set(15, 5);
    await infraTick();
    await runMailboxMaintenance();
    assert.deepEqual([(await status()).status, Number((await status()).warmup_score)], ['warming', 75]);
    await set(19, 1);
    await infraTick();
    await runMailboxMaintenance();
    assert.deepEqual([(await status()).status, (await status()).warmup_sent_today], ['ready', 20]);

    id.plans.cliente = {};
    await query('update organizations set plan_checked_at=null where id=$1', [customer]);
    // The client of OverRoi ID keeps an answer for a few seconds.
    await new Promise((r) => setTimeout(r, 31_000));
    await infraTick();
    assert.equal(
      (await one('select plan_active from organizations where id=$1', [customer])).plan_active,
      false,
    );
    assert.equal((await status()).warmup_state, 'paused');
    id.plans.cliente = { max_mailboxes: 3 };
    await query('update organizations set plan_active=true,plan_checked_at=now() where id=$1', [
      customer,
    ]);
    await infraTick();
    assert.equal((await status()).warmup_state, 'active');
  });

  await t.test('a full warmup pool waits and a refused password is reported', async () => {
    const left = warm.pool;
    warm.pool = 2;
    const extra = await core.saveMailbox({
      organizationId: customer,
      clientId: null,
      email: 'x@contato.com.br',
      displayName: 'X',
      provider: 'google',
      credentials: {
        smtpHost: 'smtp.gmail.com',
        smtpPort: 587,
        smtpSecure: false,
        imapHost: 'imap.gmail.com',
        imapPort: 993,
        imapSecure: true,
        username: 'x',
        password: 'abcdefghijklmnop',
      },
      dailyLimit: 15,
      ready: false,
      warmupMode: 'external',
      warmupDailyTarget: 20,
      warmupRampPerDay: 2,
    });
    const row = () => one('select warmup_ref,warmup_error from mailboxes where id=$1', [extra.id]);
    await infraTick();
    assert.match((await row()).warmup_error, /limite diário/);
    warm.pool = left;
    warm.badPassword = true;
    await query('update mailboxes set warmup_checked_at=null where id=$1', [extra.id]);
    await infraTick();
    assert.match((await row()).warmup_error, /535/);
    warm.badPassword = false;
    await query('update mailboxes set warmup_checked_at=null where id=$1', [extra.id]);
    await infraTick();
    assert.ok((await row()).warmup_ref);
    assert.equal((await row()).warmup_error, null);
  });

  await t.test('cancelling stops the charge and holds the place until the paid period ends', async () => {
    const box = await one("select id,supplier_uid from mailboxes where email='ana.souza@contato.com.br'");
    const before = await mailboxSlots(customer);
    assert.equal(await archiveMailbox(customer, box.id), true);
    await infraTick();
    assert.deepEqual(kit.cancels, [box.supplier_uid]);
    assert.equal(warm.boxes['ana.souza@contato.com.br'], undefined);
    const row = await one(
      'select paid_until,supplier_cancelled_at,warmup_ref from mailboxes where id=$1',
      [box.id],
    );
    assert.equal(row.paid_until.toISOString(), '2099-01-01T00:00:00.000Z');
    assert.equal(row.warmup_ref, null);
    assert.equal(await mailboxSlots(customer), before);
    await infraTick();
    assert.equal(kit.cancels.length, 1);
    await query("update mailboxes set paid_until=now()-interval '1 day' where id=$1", [box.id]);
    assert.equal(await mailboxSlots(customer), before - 1);
  });
});
