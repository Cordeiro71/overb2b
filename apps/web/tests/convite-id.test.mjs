// Depois de npm run build:core. Só roda com um Postgres local descartável e vazio.
// B2B_INVITE_TEST_URL=postgres://postgres@127.0.0.1:<porta>/b2b_invite_test node --test apps/web/tests/convite-id.test.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInThisContext } from 'node:vm';
import * as jose from 'jose';
import * as sdk from '@overroi/id-sdk';
import * as oidc from '@overroi/id-sdk/oidc';
import ts from 'typescript';

const url = process.env.B2B_INVITE_TEST_URL;
const require = createRequire(import.meta.url);
const app = 'https://b2b.example.test';
const jar = new Map();
const adapters = {
  '@overroi/id-sdk': sdk, '@overroi/id-sdk/oidc': oidc, jose,
  'next/headers': { cookies: async () => ({
    get: key => jar.has(key) ? { value: jar.get(key) } : undefined,
    set: (key, value) => jar.set(key, value),
    delete: key => jar.delete(key.name || key),
  }) },
};
function load(file) {
  const source = readFileSync(new URL('../src/' + file + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const exports = {};
  runInThisContext('(function(exports,require){' + outputText + '\n})', { filename: file })(
    exports, name => adapters[name] ?? (name.startsWith('@/') ? (adapters[name] = load(name.slice(2))) : require(name)),
  );
  return exports;
}

test('convite com OverRoi ID local e PostgreSQL', { skip: !url }, async t => {
  if (!/^postgres:\/\/postgres@127\.0\.0\.1:\d+\/b2b_invite_test$/.test(url)) throw Error('Use o banco local de teste.');
  const { privateKey, publicKey } = await jose.generateKeyPair('RS256');
  const jwk = { ...await jose.exportJWK(publicKey), kid: 'test', alg: 'RS256' };
  let idToken;
  const server = createServer((req, res) => {
    const issuer = process.env.OVERROI_ID_URL;
    const bodies = {
      '/.well-known/openid-configuration': { issuer, authorization_endpoint: issuer + '/auth',
        token_endpoint: issuer + '/token', jwks_uri: issuer + '/jwks' },
      '/jwks': { keys: [jwk] },
      '/token': { id_token: idToken, access_token: 'local-test' },
    };
    res.writeHead(bodies[req.url] ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(bodies[req.url]));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  Object.assign(process.env, {
    DATABASE_URL: url, APP_SECRET: randomUUID(), APP_URL: app, OVERROI_ID_ENABLED: 'true',
    OVERROI_ID_URL: 'http://127.0.0.1:' + server.address().port, OVERROI_ID_CLIENT_ID: 'test',
    OVERROI_ID_CLIENT_SECRET: 'local-test', OVERROI_ENTITLEMENTS: 'off',
  });
  const core = adapters['@overb2b/core'] = await import('@overb2b/core');
  t.after(() => core.closePool());
  const { query } = core;
  assert.equal((await query("select to_regclass('users') as users")).rows[0].users, null);
  await core.runMigrations();
  const start = load('app/api/auth/overroi/route').GET;
  const callback = load('app/api/auth/overroi/callback/route').GET;
  const invite = load('app/api/auth/invite/route');
  const { getSession } = adapters['@/lib/auth'];
  const { hashToken, newToken } = adapters['@/lib/access'];
  const [a,b] = (await query("insert into organizations(name,slug) values ('Luar','luar'), ('Sol','sol') returning id")).rows;
  async function create(email, org = a, role = 'member') {
    const token = newToken();
    const { rows: [row] } = await query(`insert into organization_invites(organization_id,email,role,token_hash,expires_at)
      values($1,$2,$3,$4,now()+interval '1 hour') returning id`, [org.id,email,role,hashToken(token)]);
    return { id: row.id, token };
  }
  async function login(email, token, verified = true) {
    jar.clear();
    const entry = app + '/api/auth/overroi' + (token ? '?next=' + encodeURIComponent('/invite?token=' + token) : '');
    const params = new URL((await start(new Request(entry))).headers.get('location')).searchParams;
    idToken = await new jose.SignJWT({ nonce: params.get('nonce'), email, email_verified: verified, name:'Lia' })
      .setProtectedHeader({ alg:'RS256', kid:'test' }).setIssuer(process.env.OVERROI_ID_URL)
      .setAudience('test').setSubject('id-'+email).setIssuedAt().setExpirationTime('2m').sign(privateKey);
    const result = await callback(new Request(app + '/api/auth/overroi/callback?code=test&state=' + params.get('state')));
    return new URL(result.headers.get('location'));
  }
  const post = data => invite.POST(new Request(app + '/api/auth/invite', { method:'POST',
    headers: { 'Content-Type':'application/json', Origin:app }, body:JSON.stringify(data) }));
  const list = async () => (await invite.GET(new Request(app + '/api/auth/invite?via=id'))).json();
  const pending = async id => (await query('select accepted_at is null as pending from organization_invites where id=$1',[id])).rows[0].pending;
  const orgCount = async () => (await query('select count(*)::int as n from organizations')).rows[0].n;

  await t.test('convite explícito: só a equipe escolhida, consentimento antes de criar sessão', async () => {
    const email = 'lia@example.test';
    const first = await create(email);
    const chosen = await create(email,b,'admin');
    const destination = await login(email,chosen.token);
    assert.equal(await orgCount(), 2);
    assert.equal(await getSession(), null);
    assert.equal(destination.pathname + destination.search, '/invite?via=id');
    const { invitations, nonce } = await list();
    assert.deepEqual(invitations.map(i => i.id), [chosen.id]);
    assert.equal(await pending(chosen.id), true);
    assert.notEqual((await post({ id: first.id, nonce })).status, 201);
    assert.notEqual((await post({ id: chosen.id, nonce:randomUUID() })).status, 201);
    assert.equal((await post({ id: chosen.id, nonce })).status, 201);
    const session = await getSession();
    assert.equal(session.organizationId,b.id);
    assert.equal(session.role,'admin');
    assert.equal(session.overroiSub,'id-'+email);
    assert.equal(await pending(first.id),true);
    assert.equal(await pending(chosen.id),false);
    assert.notEqual((await post({ id: chosen.id, nonce })).status,201);
  });
  await t.test('entrada pelo ID antes do link permite escolher, sem adesão automática', async () => {
    const email = 'bia@example.test';
    const first = await create(email), second = await create(email,b);
    const before = await orgCount();
    const target = await login(email);
    const session = await getSession();
    if (session) {
      const result = await post({ token:first.token, name:'Bia', password:randomUUID() });
      assert.fail(`ID criou uma organização extra? ${(await orgCount())>before}. Aceite retornou ${result.status}. Convite ainda pendente? ${await pending(first.id)}.`);
    }
    assert.equal(target.pathname, '/invite');
    assert.equal(await orgCount(),before);
    assert.equal(await getSession(),null);
    const { invitations, nonce } = await list();
    assert.deepEqual(invitations.map(i => i.id).sort(),[first.id,second.id].sort());
    assert.equal((await post({id:first.id,nonce})).status,201);
    assert.equal((await getSession()).organizationId,a.id);
    assert.equal(await pending(second.id),true);
    await login(email);
    assert.equal((await getSession()).organizationId,a.id);
  });
  await t.test('conta de outra organização preservada e convite não consumido em conflito local ou pelo ID', async () => {
    jar.clear();
    const email = 'rafa@example.test';
    const inv = await create(email);
    await query("insert into users(organization_id,email,name,password_hash) values($1,$2,'Rafa','dummy')",[b.id,email]);
    const conflict = await post({token:inv.token,name:'Rafa',password:randomUUID()});
    assert.equal(await pending(inv.id),true);
    assert.equal(conflict.status,409);
    assert.equal((await login(email,inv.token)).searchParams.get('overroi_error'),'invite_conflict');
    assert.equal(await pending(inv.id),true);
    const { rows:[existing] } = await query('select organization_id,overroi_sub from users where email=$1',[email]);
    assert.deepEqual(existing,{organization_id:b.id,overroi_sub:null});
  });
  await t.test('conta errada, endereço não verificado e convite expirado não criam usuário', async () => {
    const email = 'leo@example.test';
    const inv = await create(email);
    assert.equal((await login('outra@example.test',inv.token)).searchParams.get('overroi_error'),'invite_mismatch');
    assert.equal((await login(email,inv.token,false)).searchParams.get('overroi_error'),'email_not_verified');
    assert.equal((await login(email,undefined,false)).searchParams.get('overroi_error'),'email_not_verified');
    assert.equal((await query('select 1 from users where email=$1',[email])).rowCount,0);
    await login(email,inv.token);
    const {nonce} = await list();
    await query("update organization_invites set expires_at=now() where id=$1",[inv.id]);
    assert.equal((await post({id:inv.id,nonce})).status,410);
    assert.equal(await pending(inv.id),true);
    assert.equal(await orgCount(),2);
  });
  await t.test('duplo clique e entrada pelo ID após cadastro local preservam a equipe', async () => {
    const email = 'rui@example.test';
    const inv = await create(email);
    const submit = () => post({token:inv.token,name:'Rui',password:randomUUID()});
    assert.deepEqual((await Promise.all([submit(), submit()])).map(r=>r.status).sort(),[201,410]);
    await login(email);
    assert.equal((await getSession()).organizationId,a.id);
    assert.equal((await getSession()).role,'member');
  });
  await t.test('novo cadastro sem convite cria apenas a própria organização e não intercepta outra conta', async () => {
    const count = await orgCount();
    const inv = await create('vizinho@example.test');
    await login('nova@example.test');
    assert.equal((await getSession()).role,'owner');
    assert.equal(await orgCount(),count+1);
    assert.equal((await post({token: inv.token, name:'Vizinho',password:randomUUID()})).status,403);
    assert.equal(await pending(inv.id),true);
    assert.equal((await getSession()).email,'nova@example.test');
  });
  await t.test('revogar depois da confirmação de identidade mantém o acesso fechado', async () => {
    const email = 'iris@example.test';
    const invite = await create(email);
    await login(email,invite.token);
    const {nonce} = await list();
    await query('delete from organization_invites where id=$1',[invite.id]);
    assert.equal((await post({id:invite.id,nonce})).status,410);
    assert.equal(await getSession(),null);
  });
  await t.test('trocar de conta invalida a confirmação anterior e não envia o convite ao ID', async () => {
    const email = 'dani@example.test';
    const inv = await create(email);
    await login(email,inv.token);
    const { nonce } = await list();
    const entry = app + '/api/auth/overroi?switch=1&next=' + encodeURIComponent('/invite?token=' + inv.token);
    const target = new URL((await start(new Request(entry))).headers.get('location'));
    assert.equal(target.searchParams.get('prompt'), 'select_account');
    assert.ok(!target.href.includes(inv.token));
    assert.equal((await post({id:inv.id,nonce})).status,401);
    assert.equal(await pending(inv.id),true);
  });
});
