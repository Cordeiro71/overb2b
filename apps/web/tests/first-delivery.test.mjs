// TEST_DATABASE_URL=postgres://postgres@127.0.0.1:<porta>/b2b_test node --test apps/web/tests/first-delivery.test.mjs
// Banco local com a migração 017. O carregador não oferece rede, DNS ou transporte de e-mail real.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const url = process.env.TEST_DATABASE_URL;
const subject = 'Proposta de quinta-feira';
const body = 'Olá, {{nome}}!\nPodemos conversar? <b>Texto simples</b>';
class HttpError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
const status = (code) => (error) => error instanceof HttpError && error.status === code;

function setup(core = {}) {
  const events = [];
  const env = { DRY_RUN_MODE: 'false' };
  const mock = { events, env, outcome: 'accepted' };
  const adapters = {
    zod: { z },
    './auth': { HttpError },
    './mail-host': { assertPublicMailHost: async (host) => events.push({ host }) },
    '@overb2b/core': {
      ...core,
      decryptJson: () => ({
        smtpHost: 'smtp.example.test',
        smtpPort: 587,
        smtpSecure: false,
        username: 'usuario',
        password: 'ficticia',
      }),
    },
    nodemailer: {
      createTransport(options) {
        events.push({ options });
        return {
          async sendMail(message) {
            events.push({ message });
            if (mock.outcome === 'timeout') throw Object.assign(new Error('privada'), { code: 'ETIMEDOUT' });
            if (mock.outcome === 'refused') throw Object.assign(new Error('privada'), { responseCode: 550 });
            return { accepted: mock.outcome === 'accepted' ? [message.to.address] : [] };
          },
          close() {
            events.push({ closed: true });
          },
        };
      },
    },
  };
  const src = readFileSync(new URL('../src/lib/first-delivery.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  runInThisContext('(function(exports,require,process){' + outputText + '\n})')(
    mock,
    (key) => {
      if (!Object.hasOwn(adapters, key)) throw new Error('Dependência não simulada: ' + key);
      return adapters[key];
    },
    { env },
  );
  return mock;
}

test('simulação impede até reservar o teste ou resolver o servidor', async () => {
  const app = setup();
  app.env.DRY_RUN_MODE = 'TRUE';
  await assert.rejects(app.sendFirstTest({}, {}), status(409));
  assert.deepEqual(app.events, []);
});

test('reserva e confirmação em PostgreSQL, sem envio real', { skip: !url }, async (t) => {
  if (!URL.canParse(url)) throw Error('Use o banco local de teste.');
  const db = new URL(url);
  if (
    db.protocol !== 'postgres:' ||
    db.hostname !== '127.0.0.1' ||
    !Number(db.port) ||
    db.username !== 'postgres' ||
    db.pathname !== '/b2b_test' ||
    db.search ||
    db.hash
  ) {
    throw Error('Use o banco local de teste.');
  }
  const schema = 'first_' + randomUUID().replaceAll('-', '');
  db.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = db.href;
  const core = await import('@overb2b/core');
  const { query } = core;
  const one = async (sql, params) => (await query(sql, params)).rows[0];
  await query('create schema ' + schema);
  t.after(async () => {
    try {
      await query('drop schema ' + schema + ' cascade');
    } finally {
      await core.closePool();
    }
  });
  await core.runMigrations();
  async function account() {
    const key = randomUUID();
    const { id: organizationId } = await one(
      "insert into organizations(name,slug) values('Teste',$1) returning id",
      [key],
    );
    const email = key + '@example.test';
    const { id: userId } = await one(
      `insert into users(organization_id,email,name,role,password_hash,email_verified_at)
      values($1,$2,'Ana','admin','teste',now()) returning id`,
      [organizationId, email],
    );
    await query('insert into first_guide(organization_id,user_id,reopened) values($1,$2,true)', [
      organizationId,
      userId,
    ]);
    return { organizationId, userId, email, role: 'admin', sessionVersion: 1 };
  }
  async function draft({ organizationId: org, userId: user }) {
    const { id: clientId } = await one(
      "insert into clients(organization_id,name) values($1,'Lua') returning id",
      [org],
    );
    const { id: mailboxId } = await one(
      `insert into mailboxes
      (organization_id,client_id,email,domain,display_name,credentials_enc,access_checked_at)
      values($1,$2,$3,'example.test','Lua','simulado',now()) returning id`,
      [org, clientId, randomUUID() + '@example.test'],
    );
    const { id: campaignId } = await one(
      `insert into campaigns(organization_id,client_id,name)
      values($1,$2,'Proposta') returning id`,
      [org, clientId],
    );
    const { version } = await one(
      `insert into campaign_steps(campaign_id,step_order,subject_template,body_template)
      values($1,1,$2,$3) returning xmin::text version`,
      [campaignId, subject, body],
    );
    const revision = randomUUID();
    await query('insert into first_clients(organization_id,user_id,client_id) values($1,$2,$3)', [
      org,
      user,
      clientId,
    ]);
    await query(
      `insert into first_drafts(organization_id,user_id,client_id,campaign_id,mailbox_id,revision,step_version)
      values($1,$2,$3,$4,$5,$6,$7)`,
      [org, user, clientId, campaignId, mailboxId, revision, version],
    );
    return { clientId, mailboxId, campaignId, revision, attempt: randomUUID() };
  }
  const record = (input) => one('select * from first_delivery where attempt=$1', [input.attempt]);
  const box = (input) => one('select * from mailboxes where id=$1', [input.mailboxId]);
  const guide = (session) => one('select * from first_guide where user_id=$1', [session.userId]);
  const change = (input) =>
    query('update campaign_steps set body_template=body_template where campaign_id=$1', [input.campaignId]);

  await t.test(
    'duplo clique, texto exato, destino exclusivo, sem efeito sobre o preparo ou a campanha',
    async () => {
      const app = setup(core);
      const s = await account();
      const input = await draft(s);
      const before = await box(input);
      assert.equal(before.status, 'warming');
      await assert.rejects(app.confirmFirstTest(s, input), status(409));
      await Promise.all([app.sendFirstTest(s, input), app.sendFirstTest(s, input)]);
      assert.equal(app.events.length, 4);
      const [dns, { options }, { message }, closed] = app.events;
      assert.equal(dns.host, 'smtp.example.test');
      assert.ok(
        options.requireTLS && options.forceAuth && options.disableFileAccess && options.disableUrlAccess,
      );
      assert.match(
        message.messageId,
        /^<overb2b-first\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}@example\.test>$/,
      );
      assert.deepEqual(message, {
        messageId: message.messageId,
        headers: { 'X-OverB2B-First-Test': '1' },
        from: { name: 'Lua', address: before.email },
        to: { name: '', address: s.email },
        envelope: { from: before.email, to: [s.email] },
        subject: '[Teste] ' + subject,
        text: body,
      });
      assert.ok(closed.closed);
      assert.equal((await record(input)).state, 'accepted');
      assert.equal((await guide(s)).completed_at, null);
      assert.deepEqual(await box(input), before);
      assert.equal(
        (await one('select status from campaigns where id=$1', [input.campaignId])).status,
        'draft',
      );
      assert.equal(
        await one('select 1 from campaign_leads where campaign_id=$1', [input.campaignId]),
        undefined,
      );
      for (const table of ['leads', 'warmup_logs', 'daily_stats', 'messages']) {
        assert.equal(
          await one('select 1 from ' + table + ' where organization_id=$1', [s.organizationId]),
          undefined,
        );
      }
      await app.confirmFirstTest(s, input);
      await app.confirmFirstTest(s, input);
      assert.equal((await record(input)).state, 'confirmed');
      assert.ok((await record(input)).confirmed_at);
      assert.ok((await guide(s)).completed_at);
      assert.equal((await guide(s)).reopened, false);
      assert.ok(
        (
          await one('select completed_at from first_clients where user_id=$1 and client_id=$2', [
            s.userId,
            input.clientId,
          ])
        ).completed_at,
      );
      assert.ok(
        (await one('select completed_at from first_drafts where campaign_id=$1', [input.campaignId]))
          .completed_at,
      );
    },
  );

  await t.test('dois clientes simultâneos dividem uma reserva por pessoa em 24 horas', async () => {
    const s = await account();
    const app = setup(core);
    const inputs = [await draft(s), await draft(s)];
    const results = await Promise.allSettled(inputs.map((i) => app.sendFirstTest(s, i)));
    const lost = results.findIndex((r) => r.status === 'rejected');
    assert.equal(results[lost].reason.status, 429);
    assert.equal(app.events.filter((e) => e.message).length, 1);
    await query("update first_delivery set sent_at=now()-interval '25 hours' where user_id=$1", [s.userId]);
    await app.sendFirstTest(s, inputs[lost]);
    assert.equal(app.events.filter((e) => e.message).length, 2);
  });

  for (const [outcome, state, code] of [
    ['timeout', 'unknown', 409],
    ['empty', 'unknown', 409],
    ['refused', 'failed', 422],
  ]) {
    await t.test(outcome + ' não confirma nem dispara nova tentativa', async () => {
      const s = await account();
      const app = setup(core);
      const input = await draft(s);
      app.outcome = outcome;
      await assert.rejects(app.sendFirstTest(s, input), status(code));
      assert.equal((await record(input)).state, state);
      await assert.rejects(app.sendFirstTest(s, input), status(code));
      await assert.rejects(app.sendFirstTest(s, { ...input, attempt: randomUUID() }), status(429));
      await assert.rejects(app.confirmFirstTest(s, input), status(409));
      assert.equal((await guide(s)).completed_at, null);
      assert.equal(app.events.filter((e) => e.message).length, 1);
    });
  }

  await t.test(
    'sessão revogada, e-mail sem prova, acesso removido e outra organização não reservam',
    async () => {
      const s = await account();
      const other = await account();
      const app = setup(core);
      const input = await draft(s);
      const send = (session) => app.sendFirstTest(session, input);
      await assert.rejects(send(other), status(409));
      await assert.rejects(send({ ...s, email: 'outra@example.test' }), status(403));
      await assert.rejects(send({ ...s, sessionVersion: 2 }), status(403));
      await query('update organizations set plan_active=false where id=$1', [s.organizationId]);
      await assert.rejects(send(s), status(402));
      await query("update organizations set plan_active=true,overroi_account_status='blocked' where id=$1", [
        s.organizationId,
      ]);
      await assert.rejects(send(s), status(403));
      await query("update organizations set overroi_account_status='active' where id=$1", [s.organizationId]);
      for (const patch of [
        "role='member'",
        "role='admin',email_verified_at=null",
        'email_verified_at=now(),is_active=false',
      ]) {
        await query('update users set ' + patch + ' where id=$1', [s.userId]);
        await assert.rejects(send(s), status(403));
      }
      assert.equal(await record(input), undefined);
      assert.deepEqual(app.events, []);
    },
  );

  await t.test(
    'recusa caixa compartilhada ou não conferida, campanha com contatos e prévia alterada',
    async () => {
      const s = await account();
      const app = setup(core);
      const input = await draft(s);
      const deny = (patch = {}) => assert.rejects(app.sendFirstTest(s, { ...input, ...patch }), status(409));
      await deny({ revision: randomUUID() });
      await query('update mailboxes set client_id=null where id=$1', [input.mailboxId]);
      await query('update mailboxes set access_checked_at=now() where id=$1', [input.mailboxId]);
      await deny();
      await query('update mailboxes set client_id=$2 where id=$1', [input.mailboxId, input.clientId]);
      await deny();
      await query('update mailboxes set access_checked_at=now() where id=$1', [input.mailboxId]);
      await query(
        `insert into campaign_steps(campaign_id,step_order,subject_template,body_template)
      values($1,2,'Outro','Outro')`,
        [input.campaignId],
      );
      await deny();
      await query('delete from campaign_steps where campaign_id=$1 and step_order=2', [input.campaignId]);
      const lead = await one(
        `insert into leads(organization_id,client_id,email) values($1,$2,'contato@example.test')
      returning id`,
        [s.organizationId, input.clientId],
      );
      await query('insert into campaign_leads(campaign_id,lead_id) values($1,$2)', [
        input.campaignId,
        lead.id,
      ]);
      await deny();
      await query('delete from campaign_leads where campaign_id=$1', [input.campaignId]);
      await change(input);
      await deny();
      assert.deepEqual(app.events, []);
    },
  );

  await t.test('confirmação vinculada à pessoa, ao cliente, ao prazo e à versão do texto', async () => {
    const s = await account();
    const app = setup(core);
    const input = await draft(s);
    const other = await account();
    const second = await draft(s);
    await app.sendFirstTest(s, input);
    await assert.rejects(app.confirmFirstTest(other, input), status(409));
    await assert.rejects(app.confirmFirstTest(s, { ...input, clientId: second.clientId }), status(409));
    await query("update first_delivery set sent_at=now()-interval '8 days' where attempt=$1", [
      input.attempt,
    ]);
    await assert.rejects(app.confirmFirstTest(s, input), status(409));
    await query('update first_delivery set sent_at=now() where attempt=$1', [input.attempt]);
    await change(input);
    await assert.rejects(app.confirmFirstTest(s, input), status(409));
    assert.equal((await record(input)).state, 'accepted');
    assert.equal((await guide(s)).completed_at, null);
  });
});
