// node --test apps/web/tests/mailboxes.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

function setup(fail) {
  const events = [];
  const reject = () => { throw Object.assign(new Error('Resposta privada ' + box.password), { code: 'EAUTH' }); };
  const ensure = (action) => { events.push(action); if (fail === action) reject(); };
  const writes = [];
  class HttpError extends Error {
    constructor(message, status) { super(message); this.status = status; }
  }
  const auth = {
    HttpError,
    handleApiError: e => {
      if (!(e instanceof HttpError)) throw e;
      return Response.json({ error: e.message }, { status: e.status });
    },
    requireAdmin: async () => ({ organizationId: 'one' }),
  };
  const hosts = { assertPublicMailHost: async (...names) => {
    events.push('hosts');
    assert.equal(names.length, 2);
    if (fail === 'hosts') throw new HttpError('Servidor inválido', 400);
  } };
  const adapters = {
    zod: { z }, './auth': auth, '@/lib/auth': auth,
    './mail-host': hosts, '@/lib/mail-host': hosts,
    '@/lib/platform': { requireOperator: async () => {} },
    '@/lib/plan': { requireMailbox: async () => {
      events.push('plan');
      if (fail === 'plan') throw new HttpError('Sem plano', 402);
    } },
    '@overb2b/core': {
      saveMailbox: async () => {
        writes.push('saved');
        return { id: '17', dnsScore: 90 };
      },
      encryptJson: () => { writes.push('encrypted'); return 'protected'; },
      decryptJson: () => box,
      query: async (sql, params) => {
        if (/^update/i.test(sql.trim())) writes.push(params);
        return { rowCount: 1, rows: [{ id: '17', managed: false, credentials_enc: 'protected' }] };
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
  adapters['./smtp-direct'] = adapters['@/lib/smtp-direct'] = load('lib/smtp-direct');
  adapters['@/lib/mailboxes'] = load('lib/mailboxes');
  return { load, events, writes };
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
