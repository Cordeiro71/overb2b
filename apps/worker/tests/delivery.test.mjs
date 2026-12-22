import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import test from 'node:test';
import {
  analyzeInboundEmail,
  closePool,
  encryptJson,
  query,
  resolveDispatch,
  runMigrations,
  todayQueue,
} from '@overb2b/core';
import { processDueCampaignSends, runMailboxMaintenance } from '../dist/campaign-scheduler.js';
import { receiveInbound } from '../dist/inbound.js';
import { recordWarmupArrival } from '../dist/imap-sync.js';
import { refreshWarmupScores, sendWarmupReplies } from '../dist/warmup-engine.js';

// A small SMTP server whose answer depends on the recipient.
async function smtpServer() {
  const accepted = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let data = false;
    let to = '';
    socket.on('error', () => {});
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk;
      for (let i = buffer.indexOf('\r\n'); i >= 0; i = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (data) {
          if (line !== '.') continue;
          data = false;
          if (to.startsWith('perdido@')) return socket.destroy(); // Content delivered, answer lost.
          accepted.push(to);
          socket.write('250 ok\r\n');
        } else if (/^RCPT TO/i.test(line)) {
          to = line.match(/<(.+?)>/)[1];
          if (to.startsWith('inexistente@')) socket.write('550 5.1.1 user unknown\r\n');
          else if (to.startsWith('politica@')) socket.write('550 5.7.1 message refused\r\n');
          else socket.write('250 ok\r\n');
        } else if (/^AUTH/i.test(line)) socket.write('535 5.7.8 bad credentials\r\n');
        else if (/^EHLO/i.test(line)) socket.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (/^DATA/i.test(line)) {
          data = true;
          socket.write('354 go\r\n');
        } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, accepted, port: server.address().port };
}

test('delivery on isolated PostgreSQL', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const schema = 'delivery_' + randomUUID().replaceAll('-', '');
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = url.toString();
  process.env.DRY_RUN_MODE = 'false';
  // The fake server is on this machine.
  process.env.ALLOW_LOCAL_WEBHOOKS = 'true';
  const log = console.error;
  console.error = () => {};
  const smtp = await smtpServer();
  await query('create schema ' + schema);
  t.after(async () => {
    console.error = log;
    smtp.server.close();
    try {
      await query('drop schema ' + schema + ' cascade');
    } finally {
      await closePool();
    }
  });
  const one = async (sql, ...values) => (await query(sql, values)).rows[0];
  const add = async (sql, ...values) => (await one(sql + ' returning id', ...values)).id;
  await runMigrations();
  const org = await add("insert into organizations(name,slug) values('T','t')");
  const client = await add("insert into clients(organization_id,name) values($1,'C')", org);
  const credentials = (extra = {}) =>
    encryptJson({
      smtpHost: '127.0.0.1',
      smtpPort: smtp.port,
      smtpSecure: false,
      username: '',
      password: '',
      ...extra,
    });
  const addBox = (email, creds = credentials()) =>
    add(
      "insert into mailboxes(organization_id,client_id,email,domain,display_name,credentials_enc,status) values($1,$2,$3,split_part($3,'@',2),'Eu',$4,'ready')",
      org,
      client,
      email,
      creds,
    );
  const box = await addBox('eu@minha.test');
  const lead = (email) =>
    add(
      "insert into leads(organization_id,client_id,email,first_name,validation_status,validation_provider) values($1,$2,$3,'Ana','valid','reoon')",
      org,
      client,
      email,
    );
  const campaign = async (mailbox) => {
    const id = await add(
      "insert into campaigns(organization_id,client_id,name,status,send_window_start,send_window_end,send_days) values($1,$2,'K','active','00:00','23:59','{1,2,3,4,5,6,7}')",
      org,
      client,
    );
    await query(
      "insert into campaign_steps(campaign_id,step_order,delay_days,subject_template,body_template) values($1,1,0,'Oi','Corpo'),($1,2,3,'Oi','Segundo')",
      [id],
    );
    await query('insert into campaign_mailboxes values($1,$2)', [id, mailbox]);
    return id;
  };
  const main = await campaign(box);
  const enroll = async (email, id = main) =>
    add('insert into campaign_leads(campaign_id,lead_id) values($1,$2)', id, await lead(email));
  const job = (id) => one('select * from campaign_leads where id=$1', id);
  const mailbox = (id = box) => one('select * from mailboxes where id=$1', id);
  const tick = async () => {
    await query("update mailboxes set last_sent_at=now()-interval '1 hour',send_retry_at=null");
    return processDueCampaignSends();
  };

  await t.test('an unknown address is suppressed and the mailbox keeps sending', async () => {
    const bad = await enroll('inexistente@a.test');
    await tick();
    assert.equal((await job(bad)).status, 'bounced');
    assert.equal(
      (await one("select status from leads where email like 'inexistente@%'")).status,
      'bounced',
    );
    assert.equal(
      (await one('select count(*)::int n from outreach_dispatches where sent_at is null')).n,
      0,
    );
    const good = await enroll('bom@b.test');
    assert.equal(await tick(), 1);
    assert.equal((await job(good)).current_step, 2);
    assert.equal((await mailbox()).status, 'active');
  });

  await t.test(
    'a refusal is retried a few times, reported on the mailbox and never loops forever',
    async () => {
      const refused = await enroll('politica@c.test');
      for (let i = 0; i < 5; i++) {
        await tick();
        await query('update campaign_leads set next_send_at=now() where id=$1', [refused]);
      }
      assert.equal((await job(refused)).status, 'paused');
      assert.match((await mailbox()).last_error, /recusou/);
      // The mailbox rests before it tries another contact.
      assert.ok((await mailbox()).send_retry_at > new Date());
      const waits = await enroll('espera@b.test');
      assert.equal(await processDueCampaignSends(), 0);
      assert.equal((await job(waits)).status, 'queued');
      await query('delete from campaign_leads where id=$1', [waits]);
    },
  );

  await t.test('a lost acknowledgement holds one contact and is resolved by a person', async () => {
    const lost = await enroll('perdido@d.test');
    await tick();
    const pending = () =>
      query('select * from outreach_dispatches where uncertain_at is not null and sent_at is null');
    assert.equal((await pending()).rowCount, 1);
    await enroll('outro@e.test');
    assert.equal(await tick(), 1);
    await query('update campaign_leads set next_send_at=now() where id=$1', [lost]);
    assert.equal(await tick(), 0);
    const [{ action_key: key }] = (await pending()).rows;
    assert.equal(await resolveDispatch('999', key, true), false);
    assert.equal(await resolveDispatch(org, key, true), true);
    assert.equal(await resolveDispatch(org, key, true), false);
    const after = await job(lost);
    assert.equal(after.current_step, 2);
    assert.equal(after.status, 'in_progress');
    assert.ok(after.next_send_at > new Date());
    assert.equal(
      (await one("select count(*)::int n from messages where to_email='perdido@d.test'")).n,
      1,
    );

    const retry = await enroll('perdido@f.test');
    await tick();
    await resolveDispatch(org, (await pending()).rows[0].action_key, false);
    assert.equal((await pending()).rowCount, 0);
    assert.equal((await job(retry)).current_step, 1);
    await query("update campaign_leads set status='paused' where id=$1", [retry]);
  });

  await t.test('a wrong password stops the mailbox and is visible', async () => {
    const other = await addBox('senha@minha.test', credentials({ username: 'x', password: 'y' }));
    const id = await enroll('alguem@g.test', await campaign(other));
    await tick();
    assert.equal((await mailbox(other)).status, 'error');
    assert.match((await mailbox(other)).last_error, /Senha/);
    assert.equal((await job(id)).status, 'queued');
    await query('update mailboxes set archived_at=now() where id=$1', [other]);
  });

  let uid = 0;
  const receive = (fromEmail, bodyText, inReplyTo = null) => {
    uid += 1;
    return receiveInbound({
      mailboxId: box,
      organizationId: org,
      uid,
      uidValidity: '1',
      fromEmail,
      fromName: 'X',
      subject: 'Re: Oi',
      bodyText,
      messageId: `<in${uid}@x>`,
      inReplyTo,
      sentAt: new Date(),
      analysis: analyzeInboundEmail({ fromEmail, subject: 'Re: Oi', bodyText }),
    });
  };
  const sentTo = (email) =>
    one(
      'select t.id,t.last_message_id from threads t where lower(contact_email)=$1 order by id desc',
      email,
    );

  await t.test('a reply with numbers is stored and a colleague joins the same conversation', async () => {
    const peer = await enroll('colega@empresa.test');
    const boss = await enroll('diretor@empresa.test');
    await query("update campaign_leads set next_send_at=now()+interval '1 day' where id=$1", [peer]);
    assert.equal(await tick(), 1);
    const thread = await sentTo('diretor@empresa.test');
    const result = await receive(
      'gerente@empresa.test',
      'Somos 550 pessoas. Quero uma proposta',
      thread.last_message_id,
    );
    assert.equal(result.threadId, thread.id);
    assert.equal(
      (await one("select from_email from messages where direction='inbound' order by id desc limit 1"))
        .from_email,
      'gerente@empresa.test',
    );
    assert.equal((await job(boss)).status, 'replied');
    assert.equal((await job(peer)).status, 'paused');
    assert.equal((await one("select count(*)::int n from inbox_receipts where outcome='review'")).n, 0);
  });

  await t.test(
    'an unmatched message from a prospected company is listed, a stranger is not',
    async () => {
      assert.equal(await receive('compras@empresa.test', 'Olá'), null);
      assert.equal(await receive('spam@desconhecido.test', 'Compre'), null);
      const { rows } = await query(
        "select from_email,subject from inbox_receipts where outcome='review'",
      );
      assert.deepEqual(rows, [{ from_email: 'compras@empresa.test', subject: 'Re: Oi' }]);
    },
  );

  await t.test(
    'daily counters reset once, bounces need a pattern and a reactivation starts clean',
    async () => {
      await query(
        "update mailboxes set warmup_sent_today=20,last_sent_at=now()-interval '3 days' where id=$1",
        [box],
      );
      await runMailboxMaintenance();
      assert.equal((await mailbox()).warmup_sent_today, 20);
      await query('update mailboxes set counters_date=counters_date-1 where id=$1', [box]);
      await runMailboxMaintenance();
      assert.equal((await mailbox()).warmup_sent_today, 0);

      const window = (sent, bounced) =>
        query(
          "update mailboxes set status='ready',bounce_base_sent=sent_total,bounce_base_bounced=bounced_total,sent_total=sent_total+$2,bounced_total=bounced_total+$3 where id=$1",
          [box, sent, bounced],
        );
      await window(40, 1);
      await runMailboxMaintenance();
      assert.equal((await mailbox()).status, 'ready');
      await window(40, 3);
      await runMailboxMaintenance();
      assert.equal((await mailbox()).status, 'paused_bounce');
      await window(0, 0);
      await runMailboxMaintenance();
      assert.equal((await mailbox()).status, 'ready');
    },
  );

  await t.test('the warmup score is measured and arrivals can be answered', async () => {
    const peer = await addBox('par@outra.test');
    await query('update mailboxes set warmup_daily_target=50,warmup_ramp_per_day=20');
    for (let i = 0; i < 6; i++)
      await query(
        "insert into warmup_logs(organization_id,from_mailbox_id,to_mailbox_id,subject,message_id) values($1,$2,$3,'Oi',$4)",
        [org, box, peer, `<w${i}@x>`],
      );
    await recordWarmupArrival(peer, ['<w0@x>', '<w1@x>', '<w2@x>'], 'inbox');
    await recordWarmupArrival(peer, ['<w3@x>'], 'spam');
    await refreshWarmupScores();
    assert.equal((await mailbox()).warmup_score, null);
    await recordWarmupArrival(peer, ['<w4@x>'], 'spam');
    await refreshWarmupScores();
    assert.equal((await mailbox()).warmup_score, '60.00');
    await query("update warmup_logs set reply_due_at=now() where message_id='<w0@x>'");
    await query("update warmup_logs set reply_due_at=null where message_id<>'<w0@x>'");
    assert.equal(await sendWarmupReplies(), 1);
    assert.equal(await sendWarmupReplies(), 0);
    assert.equal(smtp.accepted.at(-1), 'eu@minha.test');
  });

  await t.test('the newest request leads the daily queue', async () => {
    const items = await todayQueue(org, client);
    assert.equal(items[0].reason, 'proposal');
    assert.equal(items[0].email, 'diretor@empresa.test');
  });
});
