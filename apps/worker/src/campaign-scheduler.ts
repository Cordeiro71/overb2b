import { hostname } from 'node:os';
import { reserveDispatch } from './dispatch.js';
import { mailboxCredentials, releaseAbandoned, settleFailure } from './delivery.js';
import {
  buildReplyHeaders,
  buildReplySubject,
  computeJitterMs,
  computeNextFollowUpDate,
  getPool,
  isInsideSendWindow,
  mapMxProviderToGroup,
  query,
  refreshBounceRate,
  renderColdEmail,
  withTransaction,
  type MxProvider,
} from '@overb2b/core';
import { sendPlainTextEmail } from './smtp-sender.js';
import { stopping } from './stop.js';

// Every container runs as PID 1. The host name tells replicas apart.
const WORKER_ID = `overb2b-worker-${hostname()}-${process.pid}`;
const WARMUP_MIN_DAYS = Number(process.env.WARMUP_MIN_DAYS_BEFORE_CAMPAIGN || 14);
const MAX_BOUNCE_RATE = Number(process.env.MAX_BOUNCE_RATE_PERCENT || 2.0);

interface DueCampaignLead {
  campaign_lead_id: string;
  campaign_id: string;
  organization_id: string;
  client_id: string;
  lead_id: string;
  assigned_mailbox_id: string | null;
  current_step: number;
  thread_root_message_id: string | null;
  last_message_id: string | null;
  references_chain: string[];
  mx_routing_enabled: boolean;
  plain_text_only: boolean;
  min_delay_minutes: number;
  max_delay_minutes: number;
  send_window_start: string;
  send_window_end: string;
  timezone: string;
  send_days: number[];
  lead_email: string;
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  role_title: string | null;
  website: string | null;
  custom_vars: Record<string, string>;
  mx_provider: MxProvider;
}

interface CandidateMailbox {
  id: string;
  email: string;
  display_name: string;
  mx_group: 'google' | 'microsoft' | 'other';
  credentials_enc: string;
  daily_limit: number;
  sent_today: number;
  last_sent_at: string | null;
}

/**
 * Resets daily counters once per business day (Brasília) and promotes mailboxes
 * that completed their warmup ramp-up period with healthy bounce rates.
 */
export async function runMailboxMaintenance(): Promise<void> {
  // The counters carry their own date. The last send says nothing about the current day.
  await query(`
    update mailboxes
    set sent_today = 0, warmup_sent_today = 0,
        counters_date = (now() at time zone 'America/Sao_Paulo')::date, updated_at = now()
    where counters_date < (now() at time zone 'America/Sao_Paulo')::date
  `);
  await releaseAbandoned();

  // Auto-promote warming mailboxes once they pass the minimum days. An unmeasured score only blocks the external warmup.
  await query(
    `update mailboxes
     set status = 'ready', updated_at = now()
     where status = 'warming'
       and warmup_started_at <= now() - ($1::int || ' days')::interval
       and case when warmup_mode = 'external' then warmup_score >= 90 else coalesce(warmup_score, 100) >= 90 end
       and bounce_rate < $2
       and archived_at is null`,
    [WARMUP_MIN_DAYS, MAX_BOUNCE_RATE],
  );

  // Circuit breaker over the window since the last reactivation.
  await refreshBounceRate(getPool());
}

/**
 * Picks the best available mailbox for a lead:
 * 1. If lead already has an assigned mailbox (for follow-up step 2+), keep the SAME mailbox for thread integrity!
 * 2. If MX Routing (ESP Matching) is enabled: prefer mailbox matching lead's MX group (Google->Google, Microsoft->Microsoft).
 * 3. Enforce daily_limit and per-mailbox jitter cooldown since last_sent_at.
 */
async function selectMailboxForLead(
  item: DueCampaignLead,
  now: Date,
): Promise<CandidateMailbox | null> {
  const leadMxGroup = mapMxProviderToGroup(item.mx_provider);

  if (item.assigned_mailbox_id) {
    const res = await query<CandidateMailbox>(
      `select id, email, display_name, mx_group, credentials_enc, daily_limit, sent_today, last_sent_at
       from mailboxes
       where id = $1 and organization_id=$2 and (client_id=$3 or client_id is null)
         and status in ('ready', 'active') and archived_at is null
         and sent_today < daily_limit and (send_retry_at is null or send_retry_at<=now())`,
      [item.assigned_mailbox_id, item.organization_id, item.client_id],
    );
    const mb = res.rows[0];
    if (!mb) return null;
    if (mb.last_sent_at) {
      const elapsedMs = now.getTime() - new Date(mb.last_sent_at).getTime();
      if (elapsedMs < item.min_delay_minutes * 60_000) return null;
    }
    return mb;
  }

  const poolRes = await query<CandidateMailbox>(
    `select m.id, m.email, m.display_name, m.mx_group, m.credentials_enc, m.daily_limit, m.sent_today, m.last_sent_at
     from mailboxes m
     join campaign_mailboxes cm on cm.mailbox_id = m.id
     where cm.campaign_id = $1 and m.organization_id=$4 and (m.client_id=$5 or m.client_id is null)
       and m.status in ('ready', 'active') and m.archived_at is null
       and m.sent_today < m.daily_limit and (m.send_retry_at is null or m.send_retry_at<=now())
     order by
       case when $2::boolean and m.mx_group = $3 then 0 else 1 end asc,
       m.sent_today asc,
       coalesce(m.last_sent_at, '1970-01-01'::timestamptz) asc`,
    [item.campaign_id, item.mx_routing_enabled, leadMxGroup, item.organization_id, item.client_id],
  );

  for (const mb of poolRes.rows) {
    if (mb.last_sent_at) {
      const elapsedMs = now.getTime() - new Date(mb.last_sent_at).getTime();
      if (elapsedMs < item.min_delay_minutes * 60_000) {
        continue;
      }
    }
    return mb;
  }

  return null;
}

/** Mail programs split a conversation when the subject changes, so a follow-up keeps the first one. */
export async function threadSubject(organizationId: string, mailboxId: string, root: string | null) {
  if (!root) return null;
  const { rows } = await query<{ subject: string }>(
    'select subject from threads where organization_id=$1 and mailbox_id=$2 and root_message_id=$3 limit 1',
    [organizationId, mailboxId, root],
  );
  return rows[0]?.subject || null;
}

/**
 * Claims up to `batchSize` due campaign_leads atomically using PostgreSQL `FOR UPDATE SKIP LOCKED`
 * so multiple worker replicas in Dokploy never double-send the same email.
 */
export async function processDueCampaignSends(batchSize = 15): Promise<number> {
  const now = new Date();

  // Release any stale locks older than 5 minutes (crash recovery)
  await query(`
    update campaign_leads
    set locked_at = null, locked_by = null
    where locked_at is not null and locked_at < now() - interval '5 minutes'
  `);

  const claimed = await withTransaction(async (client) => {
    const res = await client.query<DueCampaignLead>(
      // One contact of each campaign, then the second of each. A long queue never holds the other customers.
      `with due as (
         select x.id, x.next_send_at, x.rank
         from campaigns c
         join organizations o on o.id = c.organization_id
         cross join lateral (
           select cl.id, cl.next_send_at, row_number() over (order by cl.next_send_at, cl.id) as rank
           from campaign_leads cl
           join outreach_eligible l on l.id = cl.lead_id and l.client_id=c.client_id and l.organization_id=c.organization_id
           where cl.campaign_id = c.id
             and cl.status in ('queued', 'in_progress')
             and cl.next_send_at <= now()
             and cl.locked_at is null
             and (cl.assigned_mailbox_id is null or exists (
               select 1 from mailboxes m where m.id = cl.assigned_mailbox_id and m.archived_at is null
                 and m.status in ('ready', 'active') and m.sent_today < m.daily_limit
                 and (m.send_retry_at is null or m.send_retry_at <= now())
                 and (m.last_sent_at is null or m.last_sent_at <= now() - c.min_delay_minutes * interval '1 minute')
             ))
           order by cl.next_send_at, cl.id
           limit $1
         ) x
         where c.status = 'active'
           and coalesce(o.overroi_account_status, 'active') <> 'blocked' and o.plan_active
           and exists (
             select 1 from mailboxes m where m.organization_id = c.organization_id and m.archived_at is null
               and m.status in ('ready', 'active') and m.sent_today < m.daily_limit
               and (m.send_retry_at is null or m.send_retry_at <= now())
               and (m.last_sent_at is null or m.last_sent_at <= now() - c.min_delay_minutes * interval '1 minute')
           )
       ), candidates as (
         select cl.id
         from campaign_leads cl
         join due on due.id = cl.id
         where cl.locked_at is null and cl.status in ('queued', 'in_progress')
         order by due.rank, due.next_send_at
         limit $1
         for update of cl skip locked
       )
       update campaign_leads cl
       set locked_at = now(), locked_by = $2
       from candidates, campaigns c, leads l
       where cl.id = candidates.id
         and c.id = cl.campaign_id
         and l.id = cl.lead_id
       returning
         cl.id as campaign_lead_id,
         cl.campaign_id,
         c.organization_id,
         c.client_id,
         cl.lead_id,
         cl.assigned_mailbox_id,
         cl.current_step,
         cl.thread_root_message_id,
         cl.last_message_id,
         cl.references_chain,
         c.mx_routing_enabled,
         c.plain_text_only,
         c.min_delay_minutes,
         c.max_delay_minutes,
         c.send_window_start,
         c.send_window_end,
         c.timezone,
         c.send_days,
         l.email as lead_email,
         l.first_name,
         l.last_name,
         l.company,
         l.role_title,
         l.website,
         l.custom_vars,
         l.mx_provider`,
      [batchSize, WORKER_ID],
    );
    return res.rows;
  });

  let sentCount = 0;

  for (const [index, item] of claimed.entries()) {
    if (stopping.now) {
      await query('update campaign_leads set locked_at=null,locked_by=null where id=any($1::bigint[]) and locked_by=$2', [
        claimed.slice(index).map((c) => c.campaign_lead_id),
        WORKER_ID,
      ]);
      break;
    }
    let reserved: { key: string; mailboxId: string } | undefined;
    try {
      const scheduleConfig = {
        minDelayMinutes: item.min_delay_minutes,
        maxDelayMinutes: item.max_delay_minutes,
        sendWindowStart: item.send_window_start,
        sendWindowEnd: item.send_window_end,
        timezone: item.timezone,
        sendDays: item.send_days,
      };

      if (!isInsideSendWindow(now, scheduleConfig)) {
        const nextAllowed = computeNextFollowUpDate(now, 0, scheduleConfig);
        await query(
          `update campaign_leads set locked_at = null, locked_by = null, next_send_at = $2 where id = $1`,
          [item.campaign_lead_id, nextAllowed.toISOString()],
        );
        continue;
      }

      const stepRes = await query<{
        step_order: number;
        delay_days: number;
        subject_template: string;
        body_template: string;
        is_reply_in_thread: boolean;
      }>(
        `select step_order, delay_days, subject_template, body_template, is_reply_in_thread
         from campaign_steps
         where campaign_id = $1 and step_order >= $2
         order by step_order asc
         limit 2`,
        [item.campaign_id, item.current_step],
      );

      const currentStep = stepRes.rows[0];
      const nextStep = stepRes.rows[1];

      if (!currentStep) {
        await query(
          `update campaign_leads set status = 'completed', locked_at = null, locked_by = null, updated_at = now() where id = $1`,
          [item.campaign_lead_id],
        );
        continue;
      }

      const mailbox = await selectMailboxForLead(item, now);
      if (!mailbox) {
        // Push back with small jitter until a mailbox is ready/under cap
        const retryAt = new Date(
          now.getTime() + computeJitterMs(item.min_delay_minutes, item.max_delay_minutes),
        );
        await query(
          `update campaign_leads set locked_at = null, locked_by = null, next_send_at = $2 where id = $1`,
          [item.campaign_lead_id, retryAt.toISOString()],
        );
        continue;
      }

      const credentials = await mailboxCredentials(mailbox);

      const vars: Record<string, string | null | undefined> = {
        ...(item.custom_vars || {}),
        email: item.lead_email,
        first_name: item.first_name,
        last_name: item.last_name,
        nome: item.first_name,
        company: item.company,
        empresa: item.company,
        role: item.role_title,
        cargo: item.role_title,
        role_title: item.role_title,
        website: item.website,
        sender_name: mailbox.display_name,
      };

      let rendered = renderColdEmail(
        currentStep.subject_template,
        currentStep.body_template,
        vars,
        { plainTextOnly: item.plain_text_only },
      );

      const shouldThread =
        currentStep.step_order > 1 &&
        currentStep.is_reply_in_thread &&
        Boolean(item.last_message_id);

      const replyHeaders = shouldThread
        ? buildReplyHeaders({
            rootMessageId: item.thread_root_message_id,
            lastMessageId: item.last_message_id,
            referencesChain: item.references_chain || [],
          })
        : {};

      const finalSubject = shouldThread
        ? buildReplySubject(
            (await threadSubject(item.organization_id, mailbox.id, item.thread_root_message_id)) || rendered.subject,
          )
        : rendered.subject;

      const reservation = await reserveDispatch({
        kind: 'campaign', id: item.campaign_lead_id, step: item.current_step, worker: WORKER_ID,
        organizationId: item.organization_id, clientId: item.client_id, leadId: item.lead_id,
        email: item.lead_email, mailboxId: mailbox.id,
      });
      if (!reservation) {
        // This step already went out, but the contact was paused before it advanced. Move on, never repeat it.
        const repeated = await query(
          'select 1 from outreach_dispatches where action_key=$1 and sent_at is not null',
          [['campaign', item.campaign_lead_id, item.current_step].join(':')],
        );
        if (repeated.rowCount) {
          await query(
            `update campaign_leads set locked_at=null,locked_by=null,last_error=null,updated_at=now(),
               current_step=coalesce($3,current_step),next_send_at=$4,
               status=case when $3::int is null then 'completed' else 'in_progress' end
             where id=$1 and locked_by=$2 and status in ('queued','in_progress')`,
            [
              item.campaign_lead_id,
              WORKER_ID,
              nextStep?.step_order ?? null,
              computeNextFollowUpDate(now, nextStep?.delay_days ?? 0, scheduleConfig),
            ],
          );
          continue;
        }
        await query(
          `update campaign_leads set locked_at=null,locked_by=null,next_send_at=now()+interval '15 minutes',
             last_error='Envio retido. Confira a elegibilidade e as reservas de envio.'
           where id=$1 and locked_by=$2`, [item.campaign_lead_id, WORKER_ID],
        );
        continue;
      }
      reserved = { key: reservation.key, mailboxId: mailbox.id };
      if (reservation.variant) {
        rendered = renderColdEmail(currentStep.subject_template, reservation.variant, vars, {
          plainTextOnly: item.plain_text_only,
        });
      }

      const sendResult = await sendPlainTextEmail({
        messageId: reservation.messageId,
        fromEmail: mailbox.email,
        fromName: mailbox.display_name,
        toEmail: item.lead_email,
        subject: finalSubject,
        bodyText: rendered.bodyText,
        credentials,
        inReplyTo: replyHeaders.inReplyTo,
        references: replyHeaders.references,
      });

      const newRootId = item.thread_root_message_id || sendResult.messageId;
      const newRefs = Array.from(
        new Set([...(item.references_chain || []), newRootId, sendResult.messageId]),
      );

      await withTransaction(async (tx) => {
        await tx.query(
          'update outreach_dispatches set sent_at=now(),simulated=$2 where action_key=$1',
          [reservation.key, sendResult.simulated],
        );
        // 1. Update mailbox counters
        await tx.query(
          `update mailboxes
           set sent_today = sent_today + 1,
               sent_total = sent_total + 1,
               -- The person may have paused or removed it while the message was leaving.
               status = case when status = 'ready' then 'active' else status end,
               last_sent_at = now(),
               send_retry_at = null,
               last_error = case when last_error like 'IMAP:%' then last_error end,
               updated_at = now()
           where id = $1`,
          [mailbox.id],
        );

        // 2. Upsert Unibox thread & store outbound message
        const existingThread = await tx.query<{ id: string }>(
          `select id from threads
           where organization_id = $1 and mailbox_id = $2 and root_message_id = $3 and client_id=$4
           limit 1`,
          [item.organization_id, mailbox.id, newRootId, item.client_id],
        );

        let threadId = existingThread.rows[0]?.id;
        if (!threadId) {
          const tRes = await tx.query<{ id: string }>(
            `insert into threads (
               organization_id, client_id, mailbox_id, lead_id, campaign_id,
               contact_email, contact_name, subject, root_message_id, last_message_id, references_chain,
               is_unread, last_message_at
             ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, false, now())
             returning id`,
            [
              item.organization_id,
              item.client_id,
              mailbox.id,
              item.lead_id,
              item.campaign_id,
              item.lead_email,
              [item.first_name, item.last_name].filter(Boolean).join(' ') || item.lead_email,
              finalSubject,
              newRootId,
              sendResult.messageId,
              newRefs,
            ],
          );
          threadId = tRes.rows[0].id;
        } else {
          await tx.query(
            `update threads
             set last_message_id = $2, references_chain = $3, last_message_at = now(), updated_at = now()
             where id = $1`,
            [threadId, sendResult.messageId, newRefs],
          );
        }

        await tx.query(
          `insert into messages (
             thread_id, organization_id, mailbox_id, direction, from_email, to_email,
             subject, body_text, message_id, in_reply_to, sent_at
           ) values ($1, $2, $3, 'outbound', $4, $5, $6, $7, $8, $9, now())`,
          [
            threadId,
            item.organization_id,
            mailbox.id,
            mailbox.email,
            item.lead_email,
            finalSubject,
            rendered.bodyText,
            sendResult.messageId,
            replyHeaders.inReplyTo ?? null,
          ],
        );

        // 3. Advance campaign_lead state
        if (nextStep) {
          const nextSendAt = computeNextFollowUpDate(now, nextStep.delay_days, scheduleConfig);
          await tx.query(
            `update campaign_leads
             set assigned_mailbox_id = $2,
                 current_step = $3,
                 status = case when status in ('queued','in_progress') then 'in_progress' else status end,
                 next_send_at = $4,
                 last_sent_at = now(),
                 thread_root_message_id = $5,
                 last_message_id = $6,
                 references_chain = $7,
                 locked_at = null,
                 locked_by = null,
                 send_failures = 0,
                 last_error = null,
                 updated_at = now()
             where id = $1`,
            [
              item.campaign_lead_id,
              mailbox.id,
              nextStep.step_order,
              nextSendAt.toISOString(),
              newRootId,
              sendResult.messageId,
              newRefs,
            ],
          );
        } else {
          await tx.query(
            `update campaign_leads
             set assigned_mailbox_id = $2,
                 status = case when status in ('queued','in_progress') then 'completed' else status end,
                 last_sent_at = now(),
                 thread_root_message_id = $3,
                 last_message_id = $4,
                 references_chain = $5,
                 locked_at = null,
                 locked_by = null,
                 send_failures = 0,
                 last_error = null,
                 updated_at = now()
             where id = $1`,
            [
              item.campaign_lead_id,
              mailbox.id,
              newRootId,
              sendResult.messageId,
              newRefs,
            ],
          );
        }

        // 4. Daily stats increment
        await tx.query(
          `insert into daily_stats (organization_id, client_id, mailbox_id, stat_date, emails_sent)
           values ($1, $2, $3, current_date, 1)
           on conflict (mailbox_id, stat_date)
           do update set emails_sent = daily_stats.emails_sent + 1`,
          [item.organization_id, item.client_id, mailbox.id],
        );
      });

      sentCount += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[Scheduler] Falha no envio ${item.campaign_lead_id}:`, msg);
      await settleFailure({
        error: err,
        ...reserved,
        kind: 'campaign',
        id: item.campaign_lead_id,
        organizationId: item.organization_id,
        clientId: item.client_id,
        email: item.lead_email,
      }).catch((e) => console.error('[Scheduler] Falha não registrada:', e instanceof Error ? e.message : e));
    }
  }

  return sentCount;
}
