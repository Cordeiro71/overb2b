import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Client } from 'pg';
import { recheckPendingDomains, nextDnsCheck } from './dns-recheck.js';
import type { DnsHealthReport } from './dns.js';

const now = Date.parse('2026-12-26T14:00:00Z');
const report = (score: number) =>
  ({ domain: 'exemplo.test', score, mx: { provider: 'google' } }) as DnsHealthReport;

test('o limite de tentativas encerra a espera e a nota 90 interrompe no ato', () => {
  assert.equal(nextDnsCheck(90, 0, now), null);
  assert.equal(nextDnsCheck(89, 0, now), '2026-12-26T14:05:00.000Z');
  assert.equal(nextDnsCheck(89, 1, now), '2026-12-26T14:15:00.000Z');
  assert.ok(nextDnsCheck(0, 5, now));
  assert.equal(nextDnsCheck(0, 6, now), null);
});

test('caixas do mesmo domínio usam uma consulta e gravam somente a própria reserva', async () => {
  const writes: unknown[][] = [];
  const domains: string[] = [];
  const rows = [
    { id: '7', organization_id: '2', domain: 'exemplo.test', attempt: 1, claim: 't1' },
    { id: '9', organization_id: '3', domain: 'exemplo.test', attempt: 6, claim: 't2' },
  ];
  await recheckPendingDomains(async (domain) => {
    domains.push(domain);
    return report(95);
  }, async (sql, params) => {
    if (sql.includes('skip locked')) {
      assert.match(sql, /archived_at is null/);
      assert.match(sql, /dns_score < 90/);
      return { rows };
    }
    assert.match(sql, /organization_id = \$2/);
    assert.match(sql, /claimedAt' = \$3/);
    assert.doesNotMatch(sql, /warmup_|credentials|status/);
    writes.push(params!);
    return { rows: [] };
  });
  assert.deepEqual(domains, ['exemplo.test']);
  assert.deepEqual(writes.map((p) => p.slice(0, 3)), [['7','2','t1'], ['9','3','t2']]);
  assert.ok(writes.every((p) => p.includes(95)));
});

test('falha na consulta mantém o último resultado e encerra a última tentativa', async () => {
  const writes: unknown[][] = [];
  await recheckPendingDomains(async () => { throw new Error('indisponível'); }, async (sql, params) => {
    if (sql.includes('skip locked')) {
      return { rows: [{ id: '1', organization_id: '8', domain: 'outro.test', attempt: 6, claim: 't3' }] };
    }
    writes.push(params!);
    return { rows: [] };
  });
  assert.equal(writes.length, 1);
  assert.equal(writes[0][3], null);
  assert.equal(writes[0][4], null);
  assert.equal(writes[0][7], null);
});

const url = process.env.TEST_DATABASE_URL;
test('Postgres reserva no máximo quatro caixas e preserva uma conferência manual mais recente',
  { skip: !url }, async () => {
    const target = new URL(url!);
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname));
    assert.match(target.pathname, /_test$/);
    const db = new Client({ connectionString: url });
    await db.connect();
    try {
      await db.query(`create temp table mailboxes (
          id bigint primary key, organization_id bigint, domain text default 'exemplo.test',
          dns_health jsonb not null default '{}', dns_score int default 40,
          provider text default 'smtp', mx_group text default 'other',
          dns_checked_at timestamptz default now() - interval '10 minutes',
          created_at timestamptz default now(), updated_at timestamptz, archived_at timestamptz);
        set search_path to pg_temp;
        insert into mailboxes(id,organization_id) select n, n % 2 + 1 from generate_series(1,10) n;
        update mailboxes set archived_at=now() where id=1;
        update mailboxes set dns_score=90 where id=2;
        update mailboxes set dns_checked_at=now() where id=3;
        update mailboxes set dns_health='{"autoChecks":6}' where id=4;
        update mailboxes set dns_health=jsonb_build_object('nextCheckAt', now()+interval '1 hour') where id=5;
        update mailboxes set provider='microsoft' where id=7;`);
      // This test uses a single session to share a temporary table, not the production pool.
      let pending = Promise.resolve();
      const run = (sql: string, params: unknown[]) => {
        const result = pending.then(() => db.query(sql, params));
        pending = result.then(() => {}, () => {});
        return result;
      };
      const tick = await recheckPendingDomains(async () => {
        // Another attempt can reserve only the fifth row. Manual check wins for id 8.
        const other = await recheckPendingDomains(async () => report(60), run);
        assert.equal(other.checked, 1);
        await db.query("update mailboxes set dns_score=100, dns_health='{}' where id=8");
        return report(95);
      }, run);
      assert.equal(tick.checked, 4);
      const state = await db.query('select * from mailboxes order by id');
      assert.deepEqual(state.rows.map((r) => r.dns_score), [40,90,40,40,40,95,95,100,95,60]);
      assert.equal(state.rows[5].mx_group, 'google');
      assert.equal(state.rows[6].mx_group, 'microsoft');
      assert.equal(state.rows[9].dns_health.autoChecks, 1);
      assert.ok(state.rows[9].dns_health.nextCheckAt);
      assert.equal((await recheckPendingDomains(async () => report(95), run)).checked, 0);
    } finally {
      await db.end();
    }
  });
