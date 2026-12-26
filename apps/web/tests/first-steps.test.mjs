// PostgreSQL descartável local. Para a prova de escala, use FIRST_STEPS_SCALE=1.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

class HttpError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function setup(core, session) {
  const control = { session, plan: 'active', sent: 0, checks: 0 };
  const auth = {
    HttpError,
    requireSession: async () => control.session,
    handleApiError(e) {
      if (!(e instanceof HttpError)) throw e;
      return Response.json({ error: e.message }, { status: e.status });
    },
  };
  const mail = {
    MailboxAccessError: class extends Error {},
    checkMailboxConnection: async (organizationId, email) => {
      assert.equal(organizationId, control.session.organizationId);
      assert.equal(email, 'ola@example.test');
      if (control.limited) throw new HttpError('Aguarde e confira a senha de aplicativo.', 429);
      control.checks++;
      return { ok: true };
    },
  };
  const adapters = {
    zod: { z },
    'node:crypto': { randomUUID },
    './auth': auth,
    '@/lib/auth': auth,
    './mailboxes': mail,
    '@/lib/mailboxes': mail,
    '@overb2b/core': {
      ...core,
      decryptJson: () => ({}),
      organizationPlan: async () => ({ state: control.plan, limits: { mailboxes: 1 } }),
    },
    '@/lib/first-delivery': {
      sendFirstTest: async () => {
        control.sent++;
      },
    },
  };
  function load(file) {
    const exports = {};
    const src = readFileSync(new URL('../src/' + file + '.ts', import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    runInThisContext('(function(exports,require){' + outputText + '\n})', { filename: file })(
      exports,
      (key) => {
        assert.ok(Object.hasOwn(adapters, key), key);
        return adapters[key];
      },
    );
    return exports;
  }
  adapters['@/lib/first-steps'] = load('lib/first-steps');
  const { GET, POST } = load('app/api/first-steps/route');
  const request = (body) =>
    new Request('https://app.example.test/api/first-steps', { method: 'POST', body: JSON.stringify(body) });
  return Object.assign(control, {
    get: (clientId = '') => GET(new Request('https://app.example.test/api/first-steps?clientId=' + clientId)),
    post: (body) => POST(request(body)),
  });
}

test('sem o esquema novo a tela normal continua disponível', async () => {
  const app = setup(
    {
      query: async () => {
        throw Object.assign(new Error(), { code: '42P01' });
      },
    },
    {},
  );
  assert.deepEqual(await (await app.get()).json(), { available: false, visible: false });
});

const url = process.env.TEST_DATABASE_URL;
test('primeiros passos entre equipes, clientes e papéis', { skip: !url }, async (t) => {
  const db = new URL(url);
  assert.ok(
    db.protocol === 'postgres:' &&
      db.hostname === '127.0.0.1' &&
      db.port &&
      db.pathname === '/b2b_test' &&
      !db.search &&
      !db.hash &&
      db.username === 'postgres',
  );
  const schema = 'first_' + randomUUID().replaceAll('-', '');
  db.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = db.href;
  const core = await import('@overb2b/core');
  const { query } = core;
  const one = async (sql, args) => (await query(sql, args)).rows[0];
  await query('create schema ' + schema);
  t.after(async () => {
    try {
      await query('drop schema ' + schema + ' cascade');
    } finally {
      await core.closePool();
    }
  });
  await core.runMigrations();
  async function user(org, role = 'owner') {
    const email = randomUUID() + '@example.test';
    const { id: userId } = await one(
      `insert into users(organization_id,email,name,password_hash,role,email_verified_at)
      values($1,$2,'Pessoa','teste',$3,now()) returning id`,
      [org, email, role],
    );
    return { organizationId: org, userId, email, role, sessionVersion: 1 };
  }
  async function client(org) {
    return (await one("insert into clients(organization_id,name) values($1,'Cliente') returning id", [org]))
      .id;
  }
  async function team() {
    const { id } = await one("insert into organizations(name,slug) values('Equipe',$1) returning id", [
      randomUUID(),
    ]);
    return { session: await user(id), clientId: await client(id) };
  }
  const { session, clientId } = await team();
  const other = await team();
  const app = setup(core, session);
  const read = async (id) => (await app.get(id)).json();
  const submit = async (body, code = 200) => {
    const res = await app.post(body);
    assert.equal(res.status, code);
    return res.json();
  };
  const org = session.organizationId;
  if (process.env.FIRST_STEPS_SCALE === '1') {
    await query(
      `insert into leads(organization_id,client_id,email) select $1,$2,'n'||n||'@example.test'
      from generate_series(1,500000) as n`,
      [other.session.organizationId, other.clientId],
    );
    await query('analyze leads');
    const times = [[], []];
    for (let i = 0; i < 30; i++) {
      app.session = i % 2 ? other.session : session;
      const start = performance.now();
      assert.equal((await read()).visible, i % 2 === 0);
      times[i % 2].push(performance.now() - start);
      if (i % 2 === 0) await query('delete from first_guide where user_id=$1', [session.userId]);
    }
    t.diagnostic(
      '500 mil contatos alheios, medianas em ms (nova, antiga) ' +
        times.map((ts) => ts.sort((a, b) => a - b)[7].toFixed(2)),
    );
    app.session = session;
  }
  assert.equal((await read()).clientId, clientId);
  assert.equal((await app.get(other.clientId)).status, 404);
  const second = await client(org);
  assert.equal((await read()).clientId, null);
  assert.equal((await submit({ action: 'dismiss', clientId })).visible, false);
  assert.equal((await read(clientId)).visible, false);
  assert.equal((await read(second)).visible, true);
  assert.equal((await read(clientId)).visible, false);
  assert.equal((await submit({ action: 'reopen', clientId })).visible, true);
  const { id: mailboxId } = await one(
    `insert into mailboxes(organization_id,client_id,email,domain,display_name,credentials_enc)
    values($1,$2,'ola@example.test','example.test','Ana','teste') returning id`,
    [org, clientId],
  );
  const check = { action: 'check', mailboxId, clientId };
  const save = {
    action: 'save',
    clientId,
    mailboxId,
    campaignId: null,
    revision: null,
    subject: 'Pergunta',
    body: 'Pode ser quinta?',
  };
  await submit(save, 409);
  await submit({ ...check, clientId: second }, 404);
  app.plan = 'none';
  await submit(check, 402);
  assert.equal(app.checks, 0);
  app.plan = 'active';
  app.limited = true;
  await submit(check, 429);
  assert.equal(app.checks, 0);
  app.limited = false;
  assert.equal((await submit(check)).boxes[0].verified, true);
  assert.deepEqual((await read(second)).boxes, []);
  const [a, b] = await Promise.all([app.post(save), app.post(save)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const { draft } = await read(clientId);
  assert.equal(draft.body, save.body);
  assert.equal((await read(second)).draft, null);
  const updated = (
    await submit({ ...save, revision: draft.revision, campaignId: draft.campaignId, body: 'Quinta às três?' })
  ).draft;
  assert.equal(updated.campaignId, draft.campaignId);
  assert.notEqual(updated.revision, draft.revision);
  const send = {
    action: 'send',
    clientId,
    mailboxId,
    revision: updated.revision,
    campaignId: updated.campaignId,
    attempt: randomUUID(),
  };
  await query(
    `insert into first_delivery(organization_id,user_id,client_id,attempt,mailbox_id,campaign_id,revision,state,sent_at)
     values($1,$2,$3,$4,$5,$6,$7,'accepted',now()-interval '25 hours'),
           ($1,$2,$8,$9,$5,$6,$10,'unknown',now())`,
    [org,session.userId,clientId,send.attempt,mailboxId,updated.campaignId,updated.revision,second,randomUUID(),randomUUID()],
  );
  const pending = await read(clientId);
  assert.equal(pending.test.attempt,send.attempt);
  assert.ok(pending.retryAt);
  assert.equal((await read(second)).test,null);
  await submit({ ...send, to: 'contato@example.test' }, 400);
  app.plan = 'none';
  await submit(send, 402);
  app.plan = 'active';
  await query("update mailboxes set credentials_enc='alterada' where id=$1", [mailboxId]);
  assert.equal((await read(clientId)).boxes[0].verified, false);
  await query("update campaign_steps set body_template='Alterado na campanha' where campaign_id=$1", [
    updated.campaignId,
  ]);
  assert.equal((await read(clientId)).draft, null);
  await submit({ ...save, campaignId: updated.campaignId, revision: updated.revision }, 409);
  app.session = await user(org, 'member');
  const member = await read(clientId);
  assert.equal(member.member, true);
  assert.equal(member.draft, null);
  assert.deepEqual(member.boxes, []);
  await submit(check, 403);
  await submit(send, 403);
  assert.equal(app.sent, 0);
  await submit(save, 403);
  const result = await submit({ ...save, mailboxId: null });
  assert.ok(result.completed && !result.visible && result.draft);
  assert.equal((await read(clientId)).visible, false);
  assert.equal(
    (await one("select count(*)::int n from campaigns where organization_id=$1 and status='draft'", [org])).n,
    2,
  );
  await query("update clients set status='archived' where id=$1", [clientId]);
  assert.equal((await app.get(clientId)).status, 404);
});
