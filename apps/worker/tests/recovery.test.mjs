import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  closePool,
  encryptJson,
  query,
  runMigrations,
  withTransaction,
  applyHistory,
  removeHistory,
  readHistoryCsv,
  stageHistory,
  todayQueue,
  inferReason,
  isOptOut,
  salesDay,
} from '@overb2b/core';
import { processHistoryBatch } from '../dist/history.js';

test('business dates use original message in São Paulo and quoted text is ignored', () => {
  const fri = new Date('2026-03-07T01:00Z');
  const signal = (s) => inferReason(s, fri, 'unclassified', false);
  assert.equal(salesDay(signal('Me chama na próxima segunda').due), '2026-03-09');
  assert.equal(salesDay(signal('Me ligue daqui a um mês').due), '2026-04-06');
  assert.equal(signal('Estarei ausente até 10/03').reason, 'absence');
  assert.equal(signal('Estou de férias.'), null);
  assert.equal(salesDay(signal('Estou de férias de 09/03 até 16/03').due), '2026-03-16');
  assert.equal(isOptOut('Pode enviar valores?\nClique aqui para se descadastrar.'), false);
  assert.equal(isOptOut('Por favor me descadastre.'), true);
  assert.equal(signal('Me ligue em 31/02').reason, 'check');
  for (const s of [
    'Não temos interesse na proposta',
    'Me remova, por favor',
    'Obrigado pela proposta',
    'OK\n> Pode enviar valores?',
    'Não quero mais receber mensagens',
  ])
    assert.equal(signal(s), null);
  assert.equal(
    signal('Pode enviar os valores?\nEm 1 de março João escreveu:\nDescadastrar').reason,
    'proposal',
  );
});
test('CSV supports localized headers, quotes and rejects invalid dates', () => {
  const header = 'email;data;direção;assunto;mensagem\n';
  const [row] = readHistoryCsv(header + 'a@example.test;2026-02-10;recebida;Oi;"Teste; A\n""B"""');
  assert.equal(
    readHistoryCsv(
      'Endereço;Hora;Tipo;Corpo;Título\nabc@example.test;2026-10-10;inbound;Olá;Contrato',
      [0, 1, 2, 4, 3],
    )[0].subject,
    'Contrato',
  );
  assert.equal(row.body, 'Teste; A\n"B"');
  assert.equal(row.date.toISOString(), '2026-02-10T15:00:00.000Z');
  assert.throws(() => readHistoryCsv(header + 'a@example.test;2026-02-30;recebida;Oi;Teste'));
  assert.throws(() => readHistoryCsv(header + 'a@example.test;2026-02-20;recebida;Oi;"Teste'));
});

test('recovery isolated PostgreSQL', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const schema = 'recovery_' + randomUUID().replaceAll('-', '');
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
  const job = async (source = 'csv') =>
    one(
      `insert into recovery_imports(organization_id,client_id,mailbox_id,requested_by,source,status,since_at,until_at,include_sent)
   values($1,$2,$3,$4,$5,$6,now()-interval '2160 hours',now(),true) returning *`,
      org,
      client,
      mailbox,
      user,
      source,
      source === 'csv' ? 'preview' : 'queued',
    );
  const get = (id) => one('select * from recovery_imports where id=$1', id);
  const ago = (d) => new Date(Date.now() - 86400000 * d);
  const incoming = (local, body) => ({
    email: local + '@example.test',
    subject: 'Proposta',
    body,
    direction: 'inbound',
    date: ago(10),
  });
  const publish = async (j) => withTransaction((tx) => applyHistory(tx, j));
  const remove = async (j) => withTransaction((tx) => removeHistory(tx, j));
  const today = () => todayQueue(org, client);
  const a = incoming('ana', 'Pode enviar uma proposta?');
  const b = incoming('bia', 'Quero um orçamento.');
  const out = { ...b, direction: 'outbound', date: ago(9), subject: 'RE: Proposta', body: 'Segue!' };
  const rows = [
    a,
    b,
    out,
    a,
    { ...a, date: ago(91) },
    incoming('c', 'Me remova da lista'),
    incoming('d', 'Não tenho interesse'),
    incoming('e', 'Me chame amanhã'),
    incoming('f', 'Estou de férias, volto amanhã'),
  ];
  const stage = async (j) =>
    withTransaction(async (tx) => {
      const n = await stageHistory(tx, j, rows);
      await tx.query(
        'update recovery_imports set scanned=$2,processed=$3,skipped=$2::int-$3::int where id=$1',
        [j.id, rows.length, n],
      );
      return n;
    });
  await t.test('preview, apply, deduplication, isolation, undo and permanent suppression', async () => {
    const j = await job();
    assert.equal(await stage(j), 7);
    assert.equal((await today()).length, 0);
    assert.equal((await one('select count(*)::int n from threads')).n, 0);
    await publish(j);
    const items = await today();
    assert.deepEqual(
      items.map((x) => x.reason),
      ['return', 'proposal', 'absence'],
    );
    assert(items.every((x) => x.review));
    assert.equal((await todayQueue(org, other)).length, 0);
    assert.equal((await todayQueue('99999', null)).length, 0);
    assert.equal((await one('select count(*)::int n from messages')).n, 0);
    const second = await job();
    assert.equal(await stage(second), 1);
    await publish(second);
    assert.equal((await today()).length, 3);
    await remove(await get(j.id));
    assert.equal((await today()).length, 0);
    assert.equal((await one('select count(*)::int n from threads')).n, 0);
    assert.equal((await one('select email from suppression_list')).email, 'c@example.test');
  });
  await t.test(
    'IMAP read-only, known client only, sent reconciliation, retry and independent cursor',
    async () => {
      await query(
        "insert into leads(organization_id,client_id,email) values($1,$2,$3),($1,$2,$4),($1,$5,'hidden@example.test')",
        [org, client, a.email, b.email, other],
      );
      await query(
        `update leads set validation_status='valid',validation_provider='reoon',status='active' where client_id=$1`,
        [client],
      );
      const eligible = async () =>
        (await one('select count(*)::int n from outreach_eligible where client_id=$1', client)).n;
      assert.equal(await eligible(), 2);
      const j = await job('imap');
      let folder,
        fail = true;
      const fetched = [];
      const reader = () => ({
        connect: async () => {},
        logout: async () => {},
        list: async () => [{ path: 'Sent', specialUse: '\\Sent' }],
        getMailboxLock: async (path, opts) => {
          assert.equal(opts.readOnly, true);
          folder = path;
          return { release() {} };
        },
        status: async () => ({ uidValidity: 42 }),
        search: async () => {
          if (folder === 'Sent' && fail) {
            fail = false;
            throw Error('offline');
          }
          return folder === 'Sent' ? [2] : [1, 2, 3];
        },
        fetchAll: async (ids) =>
          ids.map((uid) => ({
            uid,
            size: 200,
            envelope: {
              from: [
                {
                  address:
                    folder === 'Sent'
                      ? 'sales@test.example'
                      : [null, a.email, b.email, 'hidden@example.test'][uid],
                },
              ],
              to: [{ address: b.email }],
            },
          })),
        async *fetch(ids) {
          for (const uid of ids) {
            fetched.push(folder + uid);
            const row = folder === 'Sent' ? out : uid === 1 ? a : b;
            const source = Buffer.from(
              'Message-ID: <' +
                folder +
                uid +
                '@test.example>\r\nDate: ' +
                row.date.toUTCString() +
                '\r\nSubject: ' +
                row.subject +
                '\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n' +
                row.body,
            );
            yield { uid, source, internalDate: row.date };
          }
        },
      });
      assert.equal(await processHistoryBatch(reader), true, JSON.stringify(await get(j.id)));
      assert.equal((await get(j.id)).cursor_data.folder, 'Sent');
      assert.equal(await processHistoryBatch(reader), false);
      assert.equal((await get(j.id)).status, 'failed');
      await query("update recovery_imports set status='queued' where id=$1", [j.id]);
      assert.equal(await processHistoryBatch(reader), true);
      assert.deepEqual(fetched, ['INBOX1', 'INBOX2', 'Sent2']);
      const preview = await get(j.id);
      assert.equal(preview.sent_covered, true);
      assert.equal(preview.processed, 3);
      await publish(preview);
      const items = await today();
      assert.equal(items.length, 1);
      assert.equal(items[0].email, a.email);
      assert.equal(items[0].review, false);
      assert.equal(await eligible(), 0);
      await query('update clients set recovery_paused=true where id=$1', [client]);
      assert.equal((await today()).length, 0);
      await query('update clients set recovery_paused=false where id=$1', [client]);
      assert.equal((await one('select last_imap_uid from mailboxes')).last_imap_uid, '0');
      const again = await job('imap');
      await processHistoryBatch(reader);
      await processHistoryBatch(reader);
      assert.equal((await get(again.id)).processed, 0);
      await remove(await get(again.id));
      await remove(await get(j.id));
      assert.equal(await eligible(), 2);
    },
  );

  await t.test(
    'same contact can have independent commitments, a deferred item waits for the right hour',
    async () => {
      const thread = await add(
        `insert into threads(organization_id,client_id,mailbox_id,contact_email,subject)
      values ($1,$2,$3,'agenda@example.test','Plano')`,
        org,
        client,
        mailbox,
      );
      const now = new Date();
      const date = new Date(now.getTime() + 1800000);
      await query(
        `insert into commitments(organization_id,client_id,thread_id,owner_id,action,due_at,timezone,source,source_key)
      values($1,$2,$3,$4,'Primeiro',now()-interval '1 hour','America/Sao_Paulo','manual','a'),
      ($1,$2,$3,$4,'Segundo',$5,'America/Sao_Paulo','manual','b')`,
        [org, client, thread, user, date],
      );
      assert.deepEqual(
        (await today()).map((i) => i.evidence),
        ['Primeiro'],
      );
      const due = await todayQueue(org, client, undefined, thread, date);
      assert.deepEqual(
        due.map((i) => i.evidence),
        ['Primeiro', 'Segundo'],
      );
      assert.equal(new Set(due.map((i) => i.key)).size, 2);
      assert.equal(new Set(due.map((i) => i.group)).size, 1);
      await query(
        `insert into suppression_list(organization_id,client_id,email,domain,reason)
      values($1,$2,'agenda@example.test','example.test','manual')`,
        [org, client],
      );
      assert.equal((await todayQueue(org, client, undefined, thread, date)).length, 0);
    },
  );
});
