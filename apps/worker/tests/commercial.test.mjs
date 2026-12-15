import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
import test from 'node:test';
import {
  query,
  runMigrations,
  withTransaction,
  encryptJson,
  closePool,
  arm,
  plan,
  similar,
  safeSuggestion,
  simulate,
  intent,
  importOutcomes,
  importMarket,
  importMarketRows,
  radar,
  parseBooking,
  recordBooking,
  signedEvent,
  todayQueue,
  observe,
  pilotMetrics,
  prepareCases,
  campaignStudy,
  briefing,
} from '@overb2b/core';
import { nativePool } from '../dist/warmup-engine.js';
import { reserveDispatch } from '../dist/dispatch.js';
import { monitor, commercialTick } from '../dist/commercial.js';

test('meeting goal rounds at each step and preserves the CAC budget', () => {
  const values = {
    target: 12,
    qualified: 75,
    booking: 50,
    positive: 3,
    messages: 2.5,
    days: 20,
    daily: 25,
    slots: 13,
    maxAcquisition: 100000,
    close: 20,
    effort: 8000,
  };
  assert.deepEqual(plan(values), {
    companies: 1067,
    messages: 2668,
    boxes: 6,
    bookings: 16,
    positive: 32,
    slotGap: 3,
    ceiling: 12000,
  });
  assert.equal(plan({ ...values, close: 0 }).ceiling, null);
});
test('intent counts each signal once, rejects stale and unconfirmed events, and caps indirect signals', () => {
  const now = Date.now(),
    signal = (kind, days = 0, decision = 'confirmed') => ({
      kind,
      decision,
      occurred_at: new Date(now - days * 86400000),
    });
  const events = ['expansion', 'expansion', 'hiring', 'change', 'simulation', 'media'].map((k) =>
    signal(k),
  );
  events.push(signal('interest', -1), signal('interest', 0, 'review'), signal('callback', 91));
  assert.equal(intent(events, now).score, 30);
  assert.equal(intent([signal('proposal_request', 20)], now).score, 33);
  assert.equal(intent([signal('interest'), signal('interest', 1)], now).score, 35);
  assert.equal(safeSuggestion('Qual é o melhor horário?', 'Qual é o melhor horário?'), false);
  assert.equal(safeSuggestion('Agendei nossa reunião. Tudo bem?'), false);
  assert.equal(safeSuggestion('Qual é o escopo previsto?'), true);
  assert.ok(simulate('Resultado garantido, só hoje!').length >= 2);
  const target = { company_id: '1', segment: 'TI', region: 'SP', size_band: '' };
  const win = { ...target, outcome: 'qualified' },
    loss = { ...target, company_id: '2', outcome: 'lost', segment: 'Saúde' };
  assert.equal(similar(target, [win, loss]), null);
  assert.equal(similar(target, [{ ...win, company_id: '3' }, loss]).index, 17);
});
test('calendar HMAC binds payload and Calendly timestamp', () => {
  const raw = '{}',
    secret = randomUUID(),
    time = Math.floor(Date.now() / 1000);
  const sign = (x) => createHmac('sha256', secret).update(x).digest('hex');
  const auth = 't=' + time + ',v1=' + sign(time + '.' + raw);
  assert.ok(signedEvent(raw, sign(raw), secret, 'cal'));
  assert.ok(signedEvent(raw, auth, secret, 'calendly'));
  assert.ok(!signedEvent(raw, auth, secret, 'calendly', time * 1000 + 300001));
  assert.ok(!signedEvent(raw + ' ', auth, secret, 'calendly'));
  assert.ok(!signedEvent(raw, 'bad', secret, 'cal'));
});

test('commercial isolated PostgreSQL', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const schema = 'commercial_' + randomUUID().replaceAll('-', '');
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = url.toString();
  process.env.DRY_RUN_MODE = 'true';
  await query('create schema ' + schema);
  t.after(async () => {
    try {
      await query('drop schema ' + schema + ' cascade');
    } finally {
      await closePool();
    }
  });
  const one = async (sql, ...params) => (await query(sql, params)).rows[0];
  const add = async (sql, ...params) => (await one(sql + ' returning id', ...params)).id;
  await runMigrations();
  const org = await add("insert into organizations(name,slug) values('A','a')");
  const client = await add("insert into clients(organization_id,name) values($1,'A')", org);
  const other = await add("insert into clients(organization_id,name) values($1,'B')", org);
  const user = await add(
    "insert into users(organization_id,name,email,password_hash) values($1,'A','user@test.example','-')",
    org,
  );
  const mailbox = await add(
    `insert into mailboxes(organization_id,client_id,email,domain,display_name,credentials_enc,status)
   values($1,$2,'sales@test.example','test.example','Sales',$3,'ready')`,
    org,
    client,
    encryptJson({}),
  );
  await t.test(
    'organization strategy excludes native warmup without erasing mailbox preferences',
    async () => {
      await query("update mailboxes set warmup_enabled=true,warmup_mode='native' where id=$1", [mailbox]);
      const eligible = async () => (await nativePool()).some((m) => m.id === mailbox);
      assert.ok(await eligible());
      await query("update organizations set warmup_strategy='external_only' where id=$1", [org]);
      assert.equal(await eligible(), false);
      await query("update organizations set warmup_strategy='hybrid' where id=$1", [org]);
      assert.ok(await eligible());
    },
  );
  const email = 'ana@company.example';
  const lead = await add(
    "insert into leads(organization_id,client_id,email,role_title,custom_vars,validation_status,validation_provider) values($1,$2,$3,'Diretora',$4,'valid','reoon')",
    org,
    client,
    email,
    JSON.stringify({ cnpj: '04252011000110' }),
  );
  const company = (await one('select company_id from leads where id=$1', lead)).company_id;
  const key = encryptJson(randomUUID());
  await query(
    "insert into commercial_profiles(organization_id,client_id,offer,owner_id,role_target,purpose,budget,cooldown,weekly_cap,auto_prepare,calendar_key,calendar_vendor) values($1,$2,'Infraestrutura',$3,'Diretoria','Projetos',10000,2,2,true,$4,'cal')",
    [org, client, user, key],
  );
  const list = () => radar(org, client);
  await t.test('market deduplication, frozen attributes and contact approval scope', async () => {
    const csv =
      'cnpj;nome_exibicao;sigla_uf;porte\n04252011000110;Base;SP;Médio\n04252011000110;Base;SP;Médio\n04252011000111;Inválido;SP;Médio';
    const load = (apply, text = csv) =>
      withTransaction((tx) => importMarket(tx, org, client, 'overintel', '2026', text, apply));
    assert.deepEqual(await load(false), { total: 3, added: 1, known: 0, linked: 1, skipped: 2 });
    assert.equal((await list()).length, 0);
    await load(true);
    assert.equal((await load(true, csv.replaceAll('SP', 'RJ'))).known, 1);
    assert.equal((await list())[0].region, 'SP');
    assert.equal((await radar(org, other)).length, 0);
    assert.equal((await list())[0].eligible, false);
    await query(
      "update radar_accounts set lead_id=$1,approved_email=$2,approved_role='Diretora',approved_by=$3,offer='Infraestrutura',valid_until=now()+interval '1 day',site='https://example.org',keyword='vaga',watch_by=$3,next_check=now()",
      [lead, email, user],
    );
    assert.equal((await list())[0].eligible, true);
    await query("update leads set role_title='Outro'");
    assert.equal((await list())[0].eligible, false);
    await query("update leads set role_title='Diretora'");
  });
  await t.test('native catalog preview and import preserve an approved company from an older CSV', async () => {
    const rows = [
      { cnpj: '04252011000110', name: 'Base', region: 'RJ', segment: 'Tecnologia', size: 'Demais', date: null },
    ];
    const load = (apply) =>
      withTransaction((tx) => importMarketRows(tx, org, client, 'receita', '2026-11', rows, apply, '3304557'));
    const expected = { total: 1, added: 0, known: 1, linked: 1, skipped: 0 };
    assert.deepEqual(await load(false), expected);
    assert.deepEqual(await load(true), expected);
    const [entry] = await list();
    assert.equal(entry.source, 'overintel');
    assert.equal(entry.market_municipality, null);
    assert.equal(entry.region, 'SP');
    assert.equal(entry.eligible, true);
    assert.equal((await radar(org, other)).length, 0);
  });
  await t.test('catalog keeps the municipality of the selected establishment on first inclusion', async () => {
    const rows = [
      { cnpj: '11222333000181', name: 'Teste', region: 'SP', segment: 'Serviços', size: 'Demais', date: null },
    ];
    await withTransaction((tx) => importMarketRows(tx, org, other, 'receita', '2026-11', rows, true, '3509502'));
    const [account] = await radar(org, other);
    assert.equal(account.market_municipality, '3509502');
    await query('delete from companies where client_id=$1 and id=$2', [other, account.company_id]);
  });
  await t.test('authorized monitor creates one review and waits for confirmation', async () => {
    for (const body of ['Vaga comercial', 'Nova vaga de tecnologia', 'Nova vaga de tecnologia']) {
      await query('update radar_accounts set next_check=now()');
      await monitor(async () => body);
    }
    const [r] = await list();
    assert.equal(r.events.length, 1);
    assert.equal(typeof r.events[0].id, 'string');
    assert.equal(r.score.score, 0);
    await query("update commercial_events set decision='confirmed' where source='site'");
    assert.equal((await list())[0].score.score, 10);
  });
  await t.test(
    'media ledger previews spend, rejects ID conflicts and foreign companies, and detects stalled investment',
    async () => {
      const csv =
        'id;cnpj;tipo;data;centavos;referencia\nx;04252011000110;midia;' +
        new Date(Date.now() - 15 * 86400000).toISOString() +
        ';2000;grupo A';
      const load = (text, apply = true) =>
        withTransaction((tx) => importOutcomes(tx, org, client, user, text, apply));
      assert.equal((await load(csv, false)).cost, '2000');
      assert.equal((await list())[0].idle_media, '0');
      await assert.rejects(load(csv.replace('04252011000110', '11222333000181')));
      await assert.rejects(load(csv.replace('2000;', '20000;')));
      assert.equal((await load(csv)).added, 1);
      assert.equal((await load(csv)).cost, '0');
      assert.equal((await list())[0].idle_media, '2000');
      await assert.rejects(load(csv.replace('2000;', '1000;')));
    },
  );
  await t.test('campaign trial ignores simulation and enforces cooldown across jobs', async () => {
    const campaign = await add(
      "insert into campaigns(organization_id,client_id,name,status) values($1,$2,'Test','active')",
      org,
      client,
    );
    await query(
      "insert into commercial_plans(organization_id,client_id,campaign_id,assumptions,variant,started_at) values($1,$2,$3,'{}','Alternativa',now())",
      [org, client, campaign],
    );
    const id = await add(
      "insert into campaign_leads(campaign_id,lead_id,locked_by,locked_at) values($1,$2,'worker',now())",
      campaign,
      lead,
    );
    const input = {
      kind: 'campaign',
      organizationId: org,
      clientId: client,
      leadId: lead,
      mailboxId: mailbox,
      email,
      worker: 'worker',
      id,
      step: 1,
    };
    const jobs = (await Promise.all([reserveDispatch(input), reserveDispatch(input)])).filter(Boolean);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].variant, arm(campaign, company) === 'B' ? 'Alternativa' : undefined);
    await query('update outreach_dispatches set sent_at=now(),simulated=true');
    const study = () => campaignStudy(org, client, campaign);
    assert.deepEqual((await study()).trial, []);
    await query('update outreach_dispatches set simulated=false');
    assert.equal((await study()).trial[0].delivered, 1);
    await query('update campaign_leads set current_step=2');
    assert.equal(await reserveDispatch({ ...input, step: 2 }), null);
  });
  const thread = () =>
    add(
      "insert into threads(organization_id,client_id,mailbox_id,contact_email,lead_id,subject) values($1,$2,$3,$4,$5,'Infraestrutura')",
      org,
      client,
      mailbox,
      email,
      lead,
    );
  const id = await thread();
  const message = (text) =>
    add(
      "insert into messages(thread_id,organization_id,mailbox_id,direction,from_email,to_email,subject,body_text) values($1,$2,$3,'inbound',$4,'sales@test.example','Infraestrutura',$5)",
      id,
      org,
      mailbox,
      email,
      text,
    );
  await t.test(
    'case is observed once, unqualified meetings do not count, sensitive requests stop drafting',
    async () => {
      await query("update leads set status='replied' where id=$1", [lead]);
      await message('Pode enviar os valores?');
      const items = await todayQueue(org, client);
      assert.equal(items.length, 1);
      await observe(org, items);
      await observe(org, items);
      await Promise.all([prepareCases(org, client, items), prepareCases(org, client, items)]);
      await commercialTick();
      const metrics = () => pilotMetrics(org, client);
      assert.equal((await metrics()).total, 1);
      assert.equal((await metrics()).elapsed, 0);
      assert.equal((await one('select draft_state from recovery_cases')).draft_state, 'prepared');
      assert.equal((await one("select count(*) n from commercial_events where source='unibox'")).n, '1');
      await query("update recovery_cases set first_seen=now()-interval '31 days'");
      assert.equal((await metrics()).eligible, 1);
      assert.equal((await metrics()).qualified, 0);
      await query(
        "insert into commercial_events(organization_id,client_id,company_id,thread_id,source,external_id,kind,evidence,occurred_at,offer,decision) values($1,$2,$3,$4,'manual','q','qualified','OK',now()-interval '26 days','Infraestrutura','confirmed')",
        [org, client, company, id],
      );
      assert.equal((await metrics()).qualified, 1);
      await message('Pode enviar a proposta com garantia e desconto?');
      assert.equal((await briefing(org, client, id)).draft, null);
      await query(
        "insert into commercial_events(organization_id,client_id,company_id,thread_id,source,external_id,kind,evidence,occurred_at,offer,decision) values($1,$2,$3,$4,'manual','w','won','OK',now(),'Infraestrutura','confirmed')",
        [org, client, company, id],
      );
      assert.equal((await todayQueue(org, client)).length, 0);
      assert.equal((await list())[0].eligible, false);
    },
  );
  await t.test(
    'bookings match one scoped thread, suppress replay, and cancel only the correct commitment',
    async () => {
      const at = new Date().toISOString();
      const event = parseBooking(
        {
          triggerEvent: 'BOOKING_CREATED',
          createdAt: at,
          payload: { uid: 'a', startTime: at, attendees: [{ email }] },
        },
        'cal',
      );
      const record = (e) => recordBooking(client, 'cal', key, e);
      assert.equal(await recordBooking(other, 'cal', key, event), 'disabled');
      assert.equal(await record(event), 'accepted');
      assert.equal(await record(event), 'duplicate');
      await thread();
      assert.equal(await record({ ...event, id: 'b' }), 'unmatched');
      assert.equal(
        await record({ ...event, cancelled: true, at: new Date(Date.now() + 5000).toISOString() }),
        'accepted',
      );
      assert.equal(await record(event), 'duplicate');
      assert.equal((await one('select status from commitments')).status, 'cancelled');
    },
  );
});
