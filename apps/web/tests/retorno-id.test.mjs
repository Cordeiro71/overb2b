// node --test apps/web/tests/retorno-id.test.mjs
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInThisContext } from 'node:vm';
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
  const id = createServer((req, res) => {
    calls++;
    assert.equal(req.url, '/.well-known/openid-configuration');
    assert.equal(req.method, 'GET');
    const issuer = cfg.idUrl;
    const code = status === 'once' ? (calls === 1 ? 502 : 200) : status;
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
    status = 400;
    assert.equal(await location(login), appUrl + '/login?overroi_error=unavailable');
    assert.equal(calls, 1);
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
