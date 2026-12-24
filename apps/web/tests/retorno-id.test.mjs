// node --test apps/web/tests/retorno-id.test.mjs
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInThisContext } from 'node:vm';
import { createHash } from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import ts from 'typescript';
import * as sdk from '@overroi/id-sdk';
import * as oidc from '@overroi/id-sdk/oidc';

const require = createRequire(import.meta.url);
const appUrl = 'https://b2b.example.test';
const internal = 'http://0.0.0.0:3000/api/auth/overroi';
const cfg = {
  appUrl, oidcEnabled: true, clientId: 'test', clientSecret: 'local-test',
  oidcRedirectUri: appUrl + '/api/auth/overroi/callback',
};
let signedIn = true;
const adapters = {
  '@overroi/id-sdk': sdk,
  '@overroi/id-sdk/oidc': oidc,
  '@overb2b/core': { getOverRoiConfig: () => cfg, hasOverRoiServerCredentials: () => !!cfg.clientId },
  '@/lib/auth': {
    getSession: async () => null,
    getVerifiedSession: async () => signedIn ? { userId: 'a', organizationId: 'one' } : null,
  },
  'next/headers': { cookies: async () => ({ set() {}, delete() {} }) },
};

function load(file) {
  const src = readFileSync(new URL('../src/' + file + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInThisContext('(function(exports,require){' + outputText + '\n})', { filename: file })(
    exports, name => adapters[name] ?? require(name),
  );
  return exports;
}

adapters['@/lib/overroi-oidc'] = load('lib/overroi-oidc');
const login = load('app/api/auth/overroi/route').GET;
const link = load('app/api/auth/overroi/link/route').GET;

async function location(handler) {
  const response = await handler(new Request(internal + (handler === link ? '/link' : ''), {
    headers: { host: 'wrong.invalid', 'x-forwarded-host': 'wrong.invalid' },
  }));
  assert.equal(response.status, 303);
  return response.headers.get('location');
}

test('Retornos públicos com o ID indisponível e endereço interno do contêiner', async t => {
  let calls = 0;
  let status = 503;
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'test', alg: 'RS256' };
  const replies = new Map();
  let keys = 0;
  let exchanges = 0;
  const id = createServer(async (req, res) => {
    if (req.url === '/oidc/jwks') {
      keys++;
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }));
    }
    if (req.url === '/oidc/token') {
      exchanges++;
      assert.equal(req.method, 'POST');
      let body = '';
      for await (const chunk of req) body += chunk;
      const token = replies.get(new URLSearchParams(body).get('code'));
      if (!token) return res.writeHead(503).end('{}');
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        id_token: token, access_token: 'test',
      }));
    }
    calls++;
    assert.equal(req.url, '/.well-known/openid-configuration');
    assert.equal(req.method, 'GET');
    const issuer = cfg.idUrl;
    if (status === 'hang' || (calls === 1 && status === 'silent')) return;
    if (calls === 1 && status === 'partial') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.write('{');
    }
    const code = typeof status === 'number' ? status : status === 'once' && calls === 1 ? 502 : 200;
    res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify({
      issuer, authorization_endpoint: issuer + '/oidc/auth',
      token_endpoint: issuer + '/oidc/token', jwks_uri: issuer + '/oidc/jwks',
    }));
  });
  id.listen(0, '127.0.0.1');
  await once(id, 'listening');
  t.after(() => id.close());
  cfg.idUrl = 'http://127.0.0.1:' + id.address().port;

  for (const [handler, page] of [[login, '/login'], [link, '/settings']]) {
    await t.test(page + ' retorna ao app quando o ID cai', async () => {
      calls = 0;
      assert.equal(await location(handler), appUrl + page + '?overroi_error=unavailable');
      assert.equal(calls, 2);
    });
  }
  await t.test('uma falha transitória na descoberta permite iniciar a entrada', async () => {
    calls = 0;
    status = 'once';
    const target = new URL(await location(login));
    assert.equal(target.origin + target.pathname, cfg.idUrl + '/oidc/auth');
    assert.equal(calls, 2);
  });
  await t.test('sem nova tentativa para rejeição permanente', async () => {
    calls = 0;
    cfg.clientId = 'reject';
    status = 400;
    assert.equal(await location(login), appUrl + '/login?overroi_error=unavailable');
    assert.equal(calls, 1);
  });
  const getClient = adapters['@/lib/overroi-oidc'].getOverRoiOidcClient;
  for (const mode of ['silent', 'partial']) {
    await t.test('segunda leitura dentro do prazo quando a primeira para em ' + mode, async t => {
      cfg.clientId = mode;
      calls = 0;
      status = mode;
      const start = performance.now();
      const target = new URL(await location(login));
      const elapsed = performance.now() - start;
      t.diagnostic('tempo em ms: ' + Math.round(elapsed));
      assert.equal(target.origin + target.pathname, cfg.idUrl + '/oidc/auth');
      assert.equal(calls, 2);
      assert.ok(elapsed < 6000);
    });
  }
  await t.test('duas leituras travadas respeitam o prazo total e não ficam em cache', async t => {
    cfg.clientId = 'timeout';
    calls = 0;
    status = 'hang';
    const start = performance.now();
    assert.equal(await location(login), appUrl + '/login?overroi_error=unavailable');
    const elapsed = performance.now() - start;
    t.diagnostic('tempo em ms: ' + Math.round(elapsed));
    assert.equal(calls, 2);
    assert.ok(elapsed < 6600);
    status = 200;
    assert.equal(new URL(await location(login)).origin, cfg.idUrl);
    assert.equal(calls, 3);
  });
  await t.test('20 entradas fazem uma leitura de descoberta', async () => {
    cfg.clientId = 'warm';
    calls = 0;
    status = 200;
    for (let i = 0; i < 20; i++) {
      assert.equal(new URL(await location(login)).origin, cfg.idUrl);
    }
    assert.equal(calls, 1);
  });
  await t.test('descoberta vencida não mascara indisponibilidade do ID', async t => {
    cfg.clientId = 'expiry';
    calls = 0;
    status = 200;
    const client = getClient();
    await client.beginLogin({ localSub: null });
    const later = Date.now() + 3_601_000;
    t.mock.method(Date, 'now', () => later);
    status = 503;
    await assert.rejects(client.beginLogin({ localSub: null }), { code: 'unavailable' });
    assert.equal(calls, 3);
  });
  await t.test('troca de configuração ou desativação descarta a instância anterior', () => {
    for (const key of ['idUrl', 'clientId', 'clientSecret', 'oidcRedirectUri']) {
      const before = getClient();
      const old = cfg[key];
      cfg[key] = key === 'idUrl' ? old.replace('127.0.0.1', 'localhost') : old + '2';
      const changed = getClient();
      const again = getClient();
      cfg[key] = old;
      assert.ok(changed !== before && changed === again);
      assert.ok(getClient() !== before);
    }
    const prior = getClient();
    cfg.oidcEnabled = false;
    const disabled = getClient();
    cfg.oidcEnabled = true;
    assert.equal(disabled, null);
    assert.ok(getClient() !== prior);
  });
  await t.test('duas contas compartilham descoberta e chaves, cada uma com sua transação', async () => {
    cfg.clientId = 'parallel';
    calls = 0;
    status = 200;
    const subjects = ['a', 'b'];
    const flows = await Promise.all(subjects.map(localSub => getClient().beginLogin({ localSub })));
    const params = flows.map(f => new URL(f.url).searchParams);
    for (const k of ['state', 'nonce', 'code_challenge']) {
      assert.ok(params[0].get(k) && params[1].get(k) && params[0].get(k) !== params[1].get(k));
    }
    for (const [i, { transaction }] of flows.entries()) {
      const sub = subjects[i];
      assert.equal(transaction.localSub, sub);
      assert.equal(params[i].get('code_challenge_method'), 'S256');
      assert.ok(params[i].get('code_challenge') === createHash('sha256').update(transaction.verifier).digest('base64url'));
      const token = await new SignJWT({ nonce: transaction.nonce })
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuer(cfg.idUrl).setAudience(cfg.clientId).setSubject(sub)
        .setIssuedAt().setExpirationTime('2m').sign(privateKey);
      replies.set(sub, token);
      const result = await getClient().completeLogin({
        transaction, localSub: sub, callback: new URLSearchParams({ code: sub, state: transaction.state }),
      });
      assert.equal(result.identity.sub, sub);
    }
    assert.equal(calls, 1);
    assert.equal(keys, 1);
    assert.equal(exchanges, 2);
  });
  await t.test('a troca de código nunca é repetida, mesmo com 503', async () => {
    const client = getClient();
    const { transaction } = await client.beginLogin({ localSub: null });
    const before = exchanges;
    await assert.rejects(client.completeLogin({
      transaction, localSub: null, callback: new URLSearchParams({ code: 'offline', state: transaction.state }),
    }), { code: 'unavailable' });
    assert.equal(exchanges, before + 1);
  });
  await t.test('configuração ausente, conta sem sessão e vínculo desativado', async () => {
    cfg.clientId = '';
    assert.equal(await location(login), appUrl + '/login?overroi_error=not_configured');
    assert.equal(await location(link), appUrl + '/settings?overroi_error=not_configured');
    signedIn = false;
    assert.equal(await location(link), appUrl + '/login?next=/settings');
    cfg.oidcEnabled = false;
    assert.equal(await location(link), appUrl + '/settings?overroi_error=disabled');
  });
});
