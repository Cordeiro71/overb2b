// node --test apps/web/tests/mailboxes.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as cryptoModule from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const address = 'ana@example.test';
const box = {
  email: address, username: address, displayName: 'Ana', password: 'ficticia',
  smtpHost: 'smtp.example.test', imapHost: 'imap.example.test',
  smtpPort: 587, smtpSecure: false, imapPort: 993, imapSecure: true,
};
const post = (body) => new Request('https://example.test', { method: 'POST', body: JSON.stringify(body) });
const context = { params: Promise.resolve({ id: '17' }) };

function setup(fail, org = '17', database) {
  const events = [];
  const reject = () => { throw Object.assign(new Error('Resposta privada ' + box.password), { code: 'EAUTH' }); };
  const ensure = (action) => { events.push(action); if (fail === action) reject(); };
  const writes = [];
  const saved = [];
  class HttpError extends Error {
    constructor(message, status) { super(message); this.status = status; }
  }
  const auth = {
    HttpError,
    handleApiError: e => {
      if (!(e instanceof HttpError)) throw e;
      return Response.json({ error: e.message }, { status: e.status });
    },
    requireAdmin: async () => ({ organizationId: org }),
  };
  const hosts = { assertPublicMailHost: async (...names) => {
    events.push('hosts');
    assert.equal(names.length, 2);
    if (fail === 'hosts') throw new HttpError('Servidor inválido', 400);
  } };
  const adapters = {
    'node:crypto': cryptoModule, zod: { z }, './auth': auth, '@/lib/auth': auth,
    './mail-host': hosts, '@/lib/mail-host': hosts,
    '@/lib/platform': { requireOperator: async () => {} },
    '@/lib/plan': { requireMailbox: async () => {
      events.push('plan');
      if (fail === 'plan') throw new HttpError('Sem plano', 402);
    } },
    '@overb2b/core': {
      withTransaction: database?.withTransaction,
      organizationPlan: async (_,mode) => {
        assert.equal(mode,'fresh');
        return { state: fail === 'none' ? 'none' : 'active', limits:{mailboxes:1} };
      },
      saveMailbox: async input => {
        saved.push(input);
        writes.push('saved');
        return { id: '17', dnsScore: 90 };
      },
      encryptJson: () => { writes.push('encrypted'); return 'protected'; },
      decryptJson: () => box,
      query: async (sql, params) => {
        if (/auth_attempts/.test(sql)) return database.query(sql, params);
        if (/^update/i.test(sql.trim())) writes.push(params);
        return { rowCount: 1, rows: [{ id: '17', email: address, managed: false, credentials_enc: 'protected' }] };
      },
    },
    nodemailer: { createTransport: opts => ({
      verify: async () => {
        ensure('smtp');
        assert.equal(opts.forceAuth, true);
        assert.equal(opts.requireTLS, true);
        assert.equal(opts.auth.user, address);
        return true;
      },
      close: () => events.push('smtp.closed'),
    }) },
    imapflow: { ImapFlow: class {
      constructor(opts) { this.opts = opts; }
      on() {}
      async connect() {
        ensure('imap');
        assert.equal(this.opts.logger, false);
        assert.equal(this.opts.secure, true);
        this.authenticated = fail === 'preauth' ? true : this.opts.auth.user;
      }
      async mailboxOpen(path, options) {
        ensure('inbox');
        assert.equal(path, 'INBOX');
        assert.equal(options.readOnly, true);
      }
      close() { events.push('imap.closed'); }
    } },
  };
  function load(file) {
    const src = readFileSync(new URL('../src/' + file + '.ts', import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(src, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    } });
    const exports = {};
    runInThisContext('(function(exports,require){' + outputText + '\n})', { filename: file })(
      exports, name => {
        if (!(name in adapters)) throw new Error('Módulo não simulado: ' + name);
        return adapters[name];
      },
    );
    return exports;
  }
  adapters['./access'] = database ? load('lib/access') : { reserveMailbox: async () => async () => {} };
  adapters['./smtp-direct'] = adapters['@/lib/smtp-direct'] = load('lib/smtp-direct');
  adapters['@/lib/mailboxes'] = load('lib/mailboxes');
  return { load, events, writes, saved };
}

for (const failure of ['smtp', 'imap', 'preauth', 'inbox']) {
  test('não guarda uma caixa com falha em ' + failure, async () => {
    const { load, events, writes } = setup(failure);
    const response = await load('app/api/mailboxes/route').POST(post(box));
    assert.deepEqual(writes, []);
    assert.equal(response.status, 422);
    const result = await response.json();
    assert.doesNotMatch(JSON.stringify(result), /ficticia|Resposta privada/);
    assert.deepEqual(result.connection, { ok: false, smtp: failure !== 'smtp', imap: failure === 'smtp' ? null : false });
    assert.match(result.error, failure === 'smtp' ? /envio/i : /ler as respostas/i);
    assert.ok(events.includes('smtp.closed'));
    assert.equal(events.includes('imap.closed'), failure !== 'smtp');
  });
}

test('confere plano, servidores, envio e abertura da caixa em modo leitura antes de salvar', async () => {
  const { load, writes, events } = setup();
  const response = await load('app/api/mailboxes/route').POST(post(box));
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.doesNotMatch(JSON.stringify(result), /ficticia|password/);
  assert.deepEqual(result.connection, { ok: true, smtp: true, imap: true });
  assert.deepEqual(events, ['plan', 'hosts', 'smtp', 'smtp.closed', 'imap', 'inbox', 'imap.closed']);
  assert.deepEqual(writes, ['saved']);
});

test('sem plano não consulta os servidores', async () => {
  const { load, events, writes } = setup('plan');
  assert.equal((await load('app/api/mailboxes/route').POST(post(box))).status, 402);
  assert.deepEqual(writes, []);
  assert.deepEqual(events, ['plan']);
});

test('no guia, exige cliente e plano antes de autenticar e preserva o preparo', async () => {
  const blocked = setup('none');
  const connect = { ...box, guide:true, clientId:'2', skipWarmupLock:true, warmupMode:'off', isSeedPool:true };
  assert.equal((await blocked.load('app/api/mailboxes/route').POST(post(connect))).status,402);
  assert.deepEqual(blocked.events,[]);
  const {load,saved} = setup();
  const api = load('app/api/mailboxes/route');
  assert.equal((await api.POST(post({...connect,clientId:null}))).status,409);
  assert.equal((await api.POST(post(connect))).status,201);
  assert.equal(saved.length,1);
  assert.equal(saved[0].accessChecked,true);
  assert.equal(saved[0].clientId,'2');
  assert.equal(saved[0].ready,false);
  assert.equal(saved[0].warmupMode,'native');
  assert.equal(saved[0].isSeedPool,false);
});

test('servidor inválido é recusado antes de apresentar credenciais', async () => {
  const { load, events, writes } = setup('hosts');
  assert.equal((await load('app/api/mailboxes/route').POST(post(box))).status, 400);
  assert.deepEqual(events, ['plan', 'hosts']);
  assert.deepEqual(writes, []);
});

test('dados malformados não expõem a senha nem chegam ao provedor', async () => {
  const { load, events, writes } = setup();
  const req = new Request('https://example.test', { method: 'POST', body: '{"password":"ficticia"' });
  const result = await load('app/api/mailboxes/route').POST(req);
  assert.equal(result.status, 400);
  assert.doesNotMatch(await result.text(), /ficticia/);
  assert.deepEqual(events, []);
  assert.deepEqual(writes, []);
});

test('ao reconferir a caixa, a mensagem guardada e exibida nunca inclui a resposta do provedor', async () => {
  const { load, writes } = setup('imap');
  const result = await load('app/api/mailboxes/[id]/test/route').POST(post({}), context);
  const body = await result.json();
  assert.equal(body.ok, false);
  assert.equal(body.smtp, true);
  assert.equal(body.imap, false);
  assert.equal(writes[0][1], body.error);
  assert.doesNotMatch(JSON.stringify([body, writes]), /ficticia|Resposta privada/);
});

test('edição do nome não tenta login nem substitui a senha', async () => {
  const { load, events, writes } = setup();
  const res = await load('app/api/mailboxes/[id]/route').PATCH(post({ displayName: 'Luar' }), context);
  assert.equal(res.status, 200);
  assert.deepEqual(events, []);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][12], null);
});

test('edição recusada não troca o acesso nem altera o estado anterior', async () => {
  const { load, writes } = setup('imap');
  const response = await load('app/api/mailboxes/[id]/route').PATCH(post({ credentials: { password: 'nova' } }), context);
  assert.deepEqual(writes, []);
  assert.equal(response.status, 422);
  assert.doesNotMatch(await response.text(), /ficticia|nova|Resposta privada/);
});

test('não usa a senha guardada em outro servidor', async () => {
  const { load, writes, events } = setup();
  const response = await load('app/api/mailboxes/[id]/route').PATCH(post({ credentials: { smtpHost: 'outro.example.test' } }), context);
  assert.deepEqual(writes, []);
  assert.ok(!events.includes('smtp'));
  assert.equal(response.status, 400);
});

test('entrega pela plataforma não substitui acesso quando a leitura falha', async () => {
  const { load, writes } = setup('imap');
  const response = await load('app/api/platform/mailboxes/route').POST(post({ ...box, organizationId: '17', warmupMode: 'off' }));
  assert.deepEqual(writes, []);
  assert.equal(response.status, 422);
});

test('plano indisponível ou esgotado esconde a senha, plano ilimitado libera a conexão', () => {
  const { mailboxPlanNotice } = setup().load('lib/mailbox-plan');
  const plan = { state: 'active', usage: { mailboxes: { used: 1, limit: 1 } } };
  assert.ok(mailboxPlanNotice(plan));
  plan.usage.mailboxes.limit = null;
  assert.equal(mailboxPlanNotice(plan), null);
  for (const state of ['unavailable', 'unlinked', 'none']) assert.ok(mailboxPlanNotice({ ...plan, state }));
  assert.ok(mailboxPlanNotice(null));
});

// Só em PostgreSQL de teste vazio. O processo filho simula uma nova instância da web.
const databaseUrl = process.env.B2B_MAIL_TEST_URL;
test('cota compartilhada entre rotas e processos', { skip: !databaseUrl }, async () => {
  assert.match(databaseUrl, /^postgres:\/\/postgres@127\.0\.0\.1:\d+\/b2b_mail_test$/);
  process.env.DATABASE_URL = databaseUrl;
  const core = await import('@overb2b/core');
  const route = 'app/api/mailboxes';
  const check = s => s.load(route + '/[id]/test/route').POST(post({}), context);
  const edit = (s, body) => s.load(route + '/[id]/route').PATCH(post(body), context);
  const create = (s, email = address) => s.load(route + '/route').POST(post({ ...box, email }));
  const smtp = s => s.events.filter(e => e === 'smtp').length;
  try {
    const a = setup('smtp', '17', core);
    if (process.env.MAIL_RESTART === 'yes') {
      assert.equal((await check(a)).status, 429);
      assert.equal(smtp(a), 0);
      console.log('reinicio-confirmado');
      return;
    }
    await core.runMigrations();
    assert.equal((await core.query('select count(*)::int n from auth_attempts')).rows[0].n, 0);
    const good = setup(undefined, '17', core);
    for (let i = 0; i < 4; i++) assert.equal((await check(good)).status, 200);
    assert.equal((await create(a, address.toUpperCase())).status, 422);
    assert.equal((await check(good)).status, 200); // nem soma nem apaga a falha
    const platform = setup('imap', '17', core);
    assert.equal((await platform.load('app/api/platform/mailboxes/route').POST(
      post({ ...box, organizationId: '17', warmupMode: 'off' }))).status, 422);
    const tab = setup('smtp', '17', core);
    const responses = await Promise.all([edit(a, { credentials: { password: 'nova' } }), check(tab)]);
    assert.equal(responses.filter(r => r.status === 429).length, 1);
    assert.equal(smtp(a) + smtp(tab) + smtp(platform), 3);
    const denied = await create(a, 'alias@example.test');
    assert.equal(denied.status, 429);
    assert.match((await denied.json()).error, /Aguarde .*senha de aplicativo/);
    assert.equal((await edit(a, { displayName: 'Outro nome' })).status, 200);
    const changedLogin = await a.load(route + '/route').POST(post({ ...box, username: 'outra@example.test' }));
    assert.equal(changedLogin.status, 429);
    const other = setup('smtp', '17', core);
    const otherAddress = 'nina@example.test';
    const otherBox = { ...box, email: otherAddress, username: otherAddress };
    assert.equal((await other.load(route + '/route').POST(post(otherBox))).status, 422);
    assert.equal(smtp(other), 1);
    assert.equal(smtp(a) + smtp(tab) + smtp(platform), 3);
    const b = setup('smtp', '18', core);
    assert.equal((await create(b)).status, 422);
    assert.equal(smtp(b), 1);
    const env = { ...process.env, MAIL_RESTART: 'yes' };
    delete env.NODE_TEST_CONTEXT;
    const restarted = execFileSync(process.execPath, ['--test', '--test-name-pattern=cota compartilhada', fileURLToPath(import.meta.url)],
      { env, timeout: 30000, windowsHide: true, encoding: 'utf8' });
    assert.match(restarted, /reinicio-confirmado/);
    await core.query("update auth_attempts set since_at=now()-interval '16 minutes'");
    assert.equal((await check(good)).status, 200);
    assert.equal(smtp(good), 6);
    const { rows } = await core.query('select key from auth_attempts');
    assert.ok(rows.every(r => /^[a-f0-9]{64}$/.test(r.key)));
  } finally {
    await core.closePool();
  }
});
