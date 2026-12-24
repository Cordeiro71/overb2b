// TEST_DATABASE_URL must point to a disposable local *_test database.
// node --test apps/web/tests/saida-id.test.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import pg from 'pg';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';
import * as jose from 'jose';

// Load the Next routes with local cookie and persistence adapters. Keep real HTTP and jose.
function load(file, imports) {
  const src = readFileSync(new URL(file, new URL('../src/', import.meta.url)), 'utf8');
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInThisContext('(function(exports,require){' + outputText + '\n})', { filename: String(file) })(
    exports, (name) => {
      assert.ok(Object.hasOwn(imports, name), name);
      return imports[name];
    },
  );
  return exports;
}

test('O ID publica as chaves em /oidc/jwks e só a conta indicada sai uma vez', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const { privateKey, publicKey } = await jose.generateKeyPair('RS256');
  const key = { ...await jose.exportJWK(publicKey), kid: 'local', alg: 'RS256' };
  const paths = [];
  const server = createServer((req, res) => {
    paths.push(req.url);
    if (req.url !== '/oidc/jwks') return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [key] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { if (server.listening) server.close(); });
  const issuer = 'http://127.0.0.1:' + server.address().port;
  const target = new URL(process.env.TEST_DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname));
  assert.match(target.pathname, /_test$/);
  const db = new pg.Client({ connectionString: target.href });
  await db.connect();
  t.after(async () => {
    try { await db.query('rollback'); } finally { await db.end(); }
  });
  await db.query('begin; create schema r5_logout_test; set local search_path = r5_logout_test');
  const coreDir = new URL('../../../packages/core/src/', import.meta.url);
  const migrations = new URL('db/migrations/', coreDir);
  for (const name of readdirSync(migrations).filter((n) => n.endsWith('.sql')).sort()) {
    await db.query(readFileSync(new URL(name, migrations), 'utf8'));
    if (name.startsWith('015_')) {
      await db.query(`insert into overroi_logout_jtis(jti, sub) values ('old', 'B');
        insert into organizations(name, slug) values ('Test A', 'test-a'), ('Test B', 'test-b');
        insert into users(organization_id, name, email, password_hash, overroi_sub)
        select id, slug, slug || '@example.test', 'fixture', right(name, 1)
        from organizations where slug in ('test-a', 'test-b')`);
    }
  }
  async function versions() {
    return (await db.query('select session_version from users where overroi_sub in (\'A\',\'B\') order by overroi_sub'))
      .rows.map((row) => row.session_version);
  }
  assert.deepEqual(await versions(), [1, 1]);
  const helper = new URL('overroi/logout.ts', coreDir);
  const core = {
    getOverRoiConfig: () => ({ idUrl: issuer, clientId: 'overb2b', backchannelLogoutEnabled: true }),
    hasOverRoiServerCredentials: () => true,
    getPool: () => db,
    query: db.query.bind(db),
    ...(existsSync(helper) ? load(helper, {}) : {}),
  };
  const route = () => load('app/api/auth/overroi/backchannel-logout/route.ts', {
    jose, '@overb2b/core': core, '@/lib/auth': { ensureDbReady: async () => {} },
  });
  const token = (sub, id, signingKey) => new jose.SignJWT({
    events: { 'http://schemas.openid.net/event/backchannel-logout': {} },
  }).setProtectedHeader({ alg: 'RS256', kid: 'local' }).setAudience('overb2b')
    .setIssuer(issuer).setSubject(sub).setJti(id).setIssuedAt().setExpirationTime('2m').sign(signingKey);
  const post = async (handler, value) => (await handler.POST(new Request('http://localhost/logout', {
    method: 'POST', body: new URLSearchParams({ logout_token: value }),
  }))).status;
  const app = route();
  const first = await token('A', 'first', privateKey);
  assert.equal(await post(app, first), 200);
  assert.deepEqual(paths, ['/oidc/jwks']);
  assert.deepEqual(await versions(), [2, 1]);
  assert.equal(await post(app, first), 400);
  const other = await jose.generateKeyPair('RS256');
  assert.equal(await post(app, await token('B', 'other', other.privateKey)), 400);
  assert.deepEqual(await versions(), [2, 1]);
  // A fresh process has no verified public key cached.
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await post(route(), await token('B', 'offline', privateKey)), 400);
  const receipts = await db.query('select jti from overroi_logout_jtis order by jti');
  assert.deepEqual(receipts.rows, [{ jti: 'first' }, { jti: 'old' }]);
  assert.deepEqual(await versions(), [2, 1]);
});

test('Uma sessão revogada não volta em /api/auth/me com o cookie antigo', async () => {
  let version = 1;
  const core = {
    runMigrations: async () => [],
    verifySessionToken: () => ({ userId: 'A', organizationId: 'one', sessionVersion: 1 }),
    query: async (sql) => /from users/i.test(sql)
      ? { rows: [{ is_active: true, session_version: version, role: 'owner' }] }
      : { rows: [{ id: 'one' }] },
  };
  const auth = load('lib/auth.ts', {
    '@overb2b/core': core, 'next/headers': { cookies: async () => ({ get: () => ({ value: 'local' }) }) },
  });
  const me = load('app/api/auth/me/route.ts', { '@overb2b/core': core, '@/lib/auth': auth });
  assert.equal((await me.GET()).status, 200);
  version++;
  assert.equal((await me.GET()).status, 401);
});
