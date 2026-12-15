import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  analyzeInboundEmail,
  buildPresetDefinition,
  closePool,
  encryptJson,
  heuristicTriage,
  query,
  runMigrations,
  withoutUnverifiedTime,
} from '@overb2b/core';
import { receiveInbound } from '../dist/inbound.js';
import { reserveDispatch } from '../dist/dispatch.js';
import { processDueCampaignSends } from '../dist/campaign-scheduler.js';
import { processDueAutomationRuns } from '../dist/automation-engine.js';

test('a fallback asks for availability instead of inventing a time', () => {
  const result = heuristicTriage('Reunião', 'Quais horários?', 'ana@example.com');
  assert.match(result.suggestedReply, /horário/);
  assert.doesNotMatch(withoutUnverifiedTime('Vamos marcar às 14h30?'), /14h30/);
  assert.equal(withoutUnverifiedTime('Qual o melhor horário?'), 'Qual o melhor horário?');
  assert.doesNotMatch(result.suggestedReply, /\d+h|amanhã/);
});

test(
  'recovery foundation on isolated PostgreSQL',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = 'foundation_' + randomUUID().replaceAll('-', '');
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
    const one = async (sql, ...values) => (await query(sql, values)).rows[0];
    const add = async (sql, ...values) => (await one(sql + ' returning id', ...values)).id;
    assert.equal((await one('select current_schema() as name')).name, schema);
    await Promise.all([runMigrations(), runMigrations()]);
    assert.deepEqual(await runMigrations(), []);
    const org = await add("insert into organizations(name,slug) values ('Test','test')");
    const client = (name) => add('insert into clients(organization_id,name) values ($1,$2)', org, name);
    const a = await client('A'),
      b = await client('B');
    const box = (client, email) =>
      add(
        `insert into mailboxes
      (organization_id,client_id,email,domain,display_name,credentials_enc,status)
      values ($1,$2,$3,'example.test','Test',$4,'ready')`,
        org,
        client,
        email,
        encryptJson({}),
      );
    const mailboxId = await box(a, 'a@example.test');
    const shared = await box(null, 'shared@example.test');
    const lead = (client, email, cnpj = null) =>
      add(
        `insert into leads
      (organization_id,client_id,email,custom_vars,validation_provider,validation_status)
      values ($1,$2,$3,$4,'reoon','valid')`,
        org,
        client,
        email,
        JSON.stringify({ cnpj }),
      );
    const email = 'ana@uol.com.br';
    const first = await lead(a, email, '04.252.011/0001-10');
    const second = await lead(a, 'bia@other.test', '04252011000110');
    const unrelated = await lead(a, 'c@uol.com.br', '04252011000111');
    const outside = await lead(b, email, '04252011000110');
    const getLead = (id) => one('select * from leads where id=$1', id);
    const campaign = await add(
      `insert into campaigns(organization_id,client_id,name,status,send_days,send_window_start,send_window_end)
    values ($1,$2,'Test','active','{1,2,3,4,5,6,7}','00:00','23:59')`,
      org,
      a,
    );
    const job = (id) =>
      add(
        `insert into campaign_leads(campaign_id,lead_id,locked_by,locked_at)
    values ($1,$2,'worker',now())`,
        campaign,
        id,
      );
    const cl = await job(first);
    const auto = await add(
      `insert into automations(organization_id,client_id,name,status,definition,send_days,send_window_start,send_window_end)
    values ($1,$2,'Flow','active',$3,'{1,2,3,4,5,6,7}','00:00','23:59')`,
      org,
      a,
      JSON.stringify(buildPresetDefinition('outbound_classic')),
    );
    const flow = (id) =>
      add(
        `insert into automation_runs(automation_id,organization_id,client_id,lead_id,locked_by,locked_at)
    values ($1,$2,$3,$4,'worker',now())`,
        auto,
        org,
        a,
        id,
      );
    const run = await flow(second);
    const event = (uid, fromEmail = email, bodyText = 'Vamos conversar') => ({
      mailboxId,
      organizationId: org,
      uid,
      uidValidity: '1',
      fromEmail,
      fromName: 'Ana',
      subject: 'Retorno',
      bodyText,
      messageId: '<' + uid + '@example.test>',
      inReplyTo: null,
      sentAt: new Date(),
      analysis: analyzeInboundEmail({ fromEmail, subject: 'Retorno', bodyText }),
    });

    await t.test('verified root stays inside a client, bad check digits never group people', async () => {
      const root = (await getLead(first)).company_id;
      assert.ok(root);
      assert.equal((await getLead(second)).company_id, root);
      assert.notEqual((await getLead(outside)).company_id, root);
      assert.equal((await getLead(unrelated)).company_id, null);
      await assert.rejects(query('update leads set company_id=$1 where id=$2', [root, outside]), {
        code: '23503',
      });
      assert.equal(
        (await one("select cnpj_root_if_valid('12.ABC.345/01DE-35') as root")).root,
        '12ABC345',
      );
    });

    await t.test('simultaneous campaign and flow share one durable reservation', async () => {
      const base = { organizationId: org, clientId: a, worker: 'worker' };
      const keys = await Promise.all([
        reserveDispatch({ ...base, kind: 'campaign', step: 1, id: cl, leadId: first, email, mailboxId }),
        reserveDispatch({
          ...base,
          kind: 'flow',
          step: 'email_1',
          id: run,
          leadId: second,
          email: 'bia@other.test',
          mailboxId: shared,
        }),
      ]);
      assert.equal(keys.filter(Boolean).length, 1);
      await query('update outreach_dispatches set sent_at=now()');
      assert.equal(
        await reserveDispatch({
          ...base,
          kind: 'campaign',
          step: 1,
          id: cl,
          leadId: first,
          email,
          mailboxId,
        }),
        null,
      );
    });

    await t.test('unresolved shared mailbox and out-of-office do not stop a campaign', async () => {
      assert.equal(await receiveInbound({ ...event(1), mailboxId: shared }), null);
      assert.equal(
        (await one('select outcome from inbox_receipts where mailbox_id=$1', shared)).outcome,
        'review',
      );
      assert.equal(await receiveInbound(event(2, email, 'Estou de férias')), null);
      assert.equal((await getLead(first)).status, 'active');
    });

    await t.test(
      'a duplicate reply has one effect and does not touch a different client or email provider',
      async () => {
        const reply = event(3);
        const results = await Promise.all([receiveInbound(reply), receiveInbound(reply)]);
        assert.equal(results.filter(Boolean).length, 1);
        assert.equal(results.find(Boolean).clientId, a);
        assert.equal((await getLead(first)).status, 'replied');
        assert.equal((await getLead(outside)).status, 'active');
        assert.equal((await one('select status from campaign_leads where id=$1', cl)).status, 'replied');
        assert.equal(
          (await one('select exit_reason from automation_runs where id=$1', run)).exit_reason,
          'company_replied',
        );
        assert.equal(
          (await one('select replies_received from daily_stats where mailbox_id=$1', mailboxId))
            .replies_received,
          1,
        );
        assert.deepEqual(
          (await query('select id from outreach_eligible order by id')).rows.map((r) => r.id),
          [unrelated, outside],
        );
      },
    );

    await t.test(
      'a suppression cancels only open reminders and replayed keys do not duplicate them',
      async () => {
        const owner = await add(
          "insert into users (organization_id,email,name,password_hash) values ($1,'user@example.test','User','test')",
          org,
        );
        const thread = await one('select id from threads where lead_id=$1', first);
        const values = [org, a, thread.id, owner];
        const insert = `insert into commitments (organization_id,client_id,thread_id,owner_id,action,due_at,timezone,source,source_key)
      values ($1,$2,$3,$4,'Retomar',now(),'UTC','manual','same-key') on conflict do nothing`;
        assert.equal((await query(insert, values)).rowCount, 1);
        assert.equal((await query(insert, values)).rowCount, 0);
        await assert.rejects(query(insert, [org, b, thread.id, owner]), { code: '23503' });
        await query("insert into suppression_list (organization_id,client_id,email,domain) values ($1,$2,$3,'uol.com.br')", [
          org,
          b,
          email,
        ]);
        assert.equal((await one('select status from commitments')).status, 'open');
        await query('delete from suppression_list where client_id=$1', [b]);
      },
    );

    await t.test('hard bounce and opt-out are scoped and deduplicated', async () => {
      const bounce = event(
        4,
        'mailer-daemon@example.test',
        '550 user unknown\nFinal-Recipient: rfc822; ' + email,
      );
      await receiveInbound(bounce);
      await receiveInbound(bounce);
      assert.equal((await getLead(first)).status, 'bounced');
      assert.equal((await one('select status from commitments')).status, 'cancelled');
      assert.equal((await getLead(outside)).status, 'active');
      assert.equal(
        (await one('select bounced_total from mailboxes where id=$1', mailboxId)).bounced_total,
        '1',
      );
      await receiveInbound(event(5, 'c@uol.com.br', 'Por favor, remover meu contato'));
      assert.equal((await getLead(unrelated)).status, 'unsubscribed');
      assert.deepEqual((await query('select distinct client_id from suppression_list')).rows, [
        { client_id: a },
      ]);
    });

    await t.test(
      'DNS and catch-all excluded from both execution paths, verified contacts still send in dry run',
      async () => {
        const dns = await lead(a, 'dns@example.test'),
          catchAll = await lead(a, 'catch@example.test');
        const good = await lead(a, 'good@example.test'),
          goodFlow = await lead(a, 'flow@example.test');
        await query("update leads set validation_provider='native_dns' where id=$1", [dns]);
        await query("update leads set validation_status='catch_all' where id=$1", [catchAll]);
        await query(
          "insert into campaign_steps(campaign_id,step_order,subject_template,body_template) values($1,1,'Test','Hello')",
          [campaign],
        );
        await query('insert into campaign_mailboxes values ($1,$2)', [campaign, mailboxId]);
        await query('insert into automation_mailboxes values ($1,$2)', [auto, shared]);
        await job(dns);
        await job(good);
        await flow(catchAll);
        await flow(goodFlow);
        await query('update campaign_leads set locked_at=null,locked_by=null');
        await query('update automation_runs set locked_at=null,locked_by=null');
        assert.equal(await processDueCampaignSends(), 1);
        await processDueAutomationRuns();
        const sent = await query("select to_email from messages where direction='outbound' order by id");
        assert.deepEqual(
          sent.rows.map((r) => r.to_email),
          ['good@example.test', 'flow@example.test'],
        );
      },
    );
  },
);
