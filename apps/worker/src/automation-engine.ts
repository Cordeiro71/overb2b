import { hostname } from 'node:os';
import { reserveDispatch } from './dispatch.js';
import { mailboxCredentials, settleFailure } from './delivery.js';
import {
  buildReplyHeaders,
  buildReplySubject,
  computeJitterMs,
  computeNextFollowUpDate,
  durationToMs,
  extractDomainFromEmail,
  getAutomationNodeById,
  isInsideSendWindow,
  mapMxProviderToGroup,
  nextAutomationNodeId,
  query,
  renderColdEmail,
  withTransaction,
  type AutomationDefinition,
  type AutomationNode,
  type FlowCondition,
  type MxProvider,
} from '@overb2b/core';
import { threadSubject } from './campaign-scheduler.js';
import { sendPlainTextEmail } from './smtp-sender.js';
import { stopping } from './stop.js';
import { postWebhook } from './webhook.js';

const WORKER_ID = `overb2b-auto-${hostname()}-${process.pid}`;

interface DueAutomationRun {
  run_id: string;
  automation_id: string;
  organization_id: string;
  client_id: string;
  lead_id: string;
  assigned_mailbox_id: string | null;
  status: 'active' | 'waiting';
  current_node_id: string | null;
  waiting_for_reply: boolean;
  thread_root_message_id: string | null;
  last_message_id: string | null;
  references_chain: string[];
  context: Record<string, unknown>;
  definition: AutomationDefinition;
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
  lead_status: string;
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

async function logStep(
  automationId: string,
  runId: string,
  node: AutomationNode,
  status: 'entered' | 'completed' | 'skipped' | 'failed',
  handleTaken: string | null = null,
  detail: string | null = null,
): Promise<void> {
  await query(
    `insert into automation_step_logs (automation_id, run_id, node_id, node_type, status, handle_taken, detail)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [automationId, runId, node.id, node.type, status, handleTaken, detail],
  );
}

async function selectMailboxForAutomation(
  run: DueAutomationRun,
  preferredMxGroup: 'auto' | 'google' | 'microsoft' | 'other',
  now: Date,
): Promise<CandidateMailbox | null> {
  const targetMxGroup =
    preferredMxGroup !== 'auto' ? preferredMxGroup : mapMxProviderToGroup(run.mx_provider);

  if (run.assigned_mailbox_id) {
    const res = await query<CandidateMailbox>(
      `select id, email, display_name, mx_group, credentials_enc, daily_limit, sent_today, last_sent_at
       from mailboxes
       where id = $1 and organization_id=$2 and (client_id=$3 or client_id is null) and status in ('ready', 'active')
         and archived_at is null and sent_today < daily_limit and (send_retry_at is null or send_retry_at<=now())`,
      [run.assigned_mailbox_id, run.organization_id, run.client_id],
    );
    const mb = res.rows[0];
    // A follow-up only leaves from the address that started the conversation. It waits for that mailbox.
    if (!mb || (mb.last_sent_at && now.getTime() - new Date(mb.last_sent_at).getTime() < run.min_delay_minutes * 60_000))
      return null;
    return mb;
  }

  // Prefer mailboxes explicitly bound to this automation; fall back to client's ready mailboxes if none bound
  let poolRes = await query<CandidateMailbox>(
    `select m.id, m.email, m.display_name, m.mx_group, m.credentials_enc, m.daily_limit, m.sent_today, m.last_sent_at
     from mailboxes m
     join automation_mailboxes am on am.mailbox_id = m.id
     where am.automation_id = $1 and m.organization_id=$5 and (m.client_id=$6 or m.client_id is null)
       and m.status in ('ready', 'active') and m.archived_at is null
       and m.sent_today < m.daily_limit and (m.send_retry_at is null or m.send_retry_at<=now())
     order by
       case when ($2::boolean or $4::text <> 'auto') and m.mx_group = $3 then 0 else 1 end asc,
       m.sent_today asc,
       coalesce(m.last_sent_at, '1970-01-01'::timestamptz) asc`,
    [run.automation_id, run.mx_routing_enabled, targetMxGroup, preferredMxGroup, run.organization_id, run.client_id],
  );

  // The mailboxes chosen for this flow may be at their limit. The others were not chosen, so they are not used.
  const chosen = poolRes.rows.length
    ? true
    : Boolean((await query('select 1 from automation_mailboxes where automation_id=$1 limit 1', [run.automation_id])).rowCount);
  if (!chosen) {
    poolRes = await query<CandidateMailbox>(
      `select m.id, m.email, m.display_name, m.mx_group, m.credentials_enc, m.daily_limit, m.sent_today, m.last_sent_at
       from mailboxes m
       where m.organization_id = $1
         and (m.client_id = $2 or m.client_id is null)
         and m.status in ('ready', 'active') and m.archived_at is null
         and m.sent_today < m.daily_limit and (m.send_retry_at is null or m.send_retry_at<=now())
       order by
         case when ($3::boolean or $5::text <> 'auto') and m.mx_group = $4 then 0 else 1 end asc,
         m.sent_today asc,
         coalesce(m.last_sent_at, '1970-01-01'::timestamptz) asc`,
      [run.organization_id, run.client_id, run.mx_routing_enabled, targetMxGroup, preferredMxGroup],
    );
  }

  for (const mb of poolRes.rows) {
    if (mb.last_sent_at) {
      const elapsed = now.getTime() - new Date(mb.last_sent_at).getTime();
      if (elapsed < run.min_delay_minutes * 60_000) continue;
    }
    return mb;
  }
  return null;
}

async function evaluateCondition(
  cond: FlowCondition,
  run: DueAutomationRun,
): Promise<boolean> {
  switch (cond.kind) {
    case 'replied': {
      if (run.lead_status === 'replied') return true;
      const res = await query<{ cnt: string }>(
        `select count(*)::text as cnt
         from messages m
         join threads t on t.id = m.thread_id
         join automation_runs r on r.id = $3
         where t.organization_id = $1 and t.lead_id = $2 and m.direction = 'inbound' and m.is_bounce = false
           -- An absence notice or a conversation from before this flow is not an answer to it.
           and t.ai_category <> 'ooo' and m.sent_at >= r.entered_at`,
        [run.organization_id, run.lead_id, run.run_id],
      );
      return Number(res.rows[0]?.cnt || 0) > 0;
    }
    case 'ai_category': {
      const res = await query<{ ai_category: string }>(
        `select ai_category from threads
         where organization_id = $1 and lead_id = $2
         order by last_message_at desc limit 1`,
        [run.organization_id, run.lead_id],
      );
      return res.rows[0]?.ai_category === cond.category;
    }
    case 'mx_provider':
      return cond.provider === 'other'
        ? !['google', 'microsoft', 'zoho'].includes(run.mx_provider)
        : run.mx_provider === cond.provider;
    case 'lead_field': {
      let raw = '';
      if (cond.field === 'role_title') raw = run.role_title || '';
      else if (cond.field === 'company') raw = run.company || '';
      else if (cond.field === 'website') raw = run.website || '';
      else if (cond.field === 'email') raw = run.lead_email || '';
      else if (cond.field === 'tag') raw = Object.values(run.custom_vars || {}).join(' ');

      const haystack = raw.toLowerCase().trim();
      const needle = (cond.value || '').toLowerCase().trim();
      if (cond.op === 'is_set') return haystack.length > 0;
      if (cond.op === 'equals') return haystack === needle;
      if (cond.op === 'not_contains') return !haystack.includes(needle);
      return needle.length > 0 && haystack.includes(needle);
    }
  }
}

/** Whether some message still not sent to this contact can be reached from here. */
async function hasUnsentEmail(def: AutomationDefinition, from: string, runId: string): Promise<boolean> {
  const { rows } = await query<{ action_key: string }>(
    'select action_key from outreach_dispatches where run_id=$1 and sent_at is not null',
    [runId],
  );
  const sent = new Set(rows.map((r) => r.action_key.split(':').slice(2).join(':')));
  const seen = new Set<string>();
  const queue = [from];
  while (queue.length) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = getAutomationNodeById(def, id);
    if (!node) continue;
    if (node.type === 'send_email' && !sent.has(id)) return true;
    queue.push(...def.edges.filter((e) => e.from === id).map((e) => e.to));
  }
  return false;
}

async function finishRun(
  run: DueAutomationRun,
  outcome: 'end' | 'goal' | 'replied' | 'bounced' | 'unsubscribed',
  exitReason: string,
): Promise<void> {
  await withTransaction(async (tx) => {
    const finished = await tx.query(
      `update automation_runs
       set status = 'completed',
           outcome = $2,
           exit_reason = $3,
           waiting_for_reply = false,
           wait_until = null,
           locked_at = null,
           locked_by = null,
           finished_at = now(),
           updated_at = now()
       where id = $1 and status in ('active','waiting')`,
      [run.run_id, outcome, exitReason],
    );

    if (!finished.rowCount) return;
    await tx.query(
      `update automations
       set completed_count = completed_count + 1,
           goal_count = goal_count + $2,
           updated_at = now()
       where id = $1`,
      [run.automation_id, outcome === 'goal' ? 1 : 0],
    );
  });
}

/**
 * Claims due automation runs using `FOR UPDATE SKIP LOCKED` and walks up to 8 instant nodes per run.
 */
export async function processDueAutomationRuns(batchSize = 15): Promise<number> {
  const now = new Date();

  await query(`
    update automation_runs
    set locked_at = null, locked_by = null
    where locked_at is not null and locked_at < now() - interval '5 minutes'
  `);

  const claimed = await withTransaction(async (tx) => {
    const res = await tx.query<DueAutomationRun>(
      // One contact of each flow, then the second of each. A long queue never holds the other customers.
      `with due as (
         select x.id, x.next_run_at, x.rank
         from automations a
         join organizations o on o.id = a.organization_id
         cross join lateral (
           select ar.id, ar.next_run_at, row_number() over (order by ar.next_run_at, ar.id) as rank
           from automation_runs ar
           join leads l on l.id = ar.lead_id and l.client_id=a.client_id and l.organization_id=a.organization_id
           where ar.automation_id = a.id and ar.client_id=a.client_id and ar.organization_id=a.organization_id
             and ar.status in ('active', 'waiting')
             and ar.next_run_at <= now()
             and ar.locked_at is null
             and l.status not in ('bounced', 'unsubscribed')
             and not exists (
               select 1 from suppression_list s
               where s.organization_id = a.organization_id
                 and (s.client_id is null or s.client_id = a.client_id)
                 and lower(s.email) = lower(l.email)
             )
           order by ar.next_run_at, ar.id
           limit $1
         ) x
         where a.status = 'active'
           and coalesce(o.overroi_account_status, 'active') <> 'blocked' and o.plan_active
       ), candidates as (
         select ar.id
         from automation_runs ar
         join due on due.id = ar.id
         where ar.locked_at is null and ar.status in ('active', 'waiting')
         order by due.rank, due.next_run_at
         limit $1
         for update of ar skip locked
       )
       update automation_runs ar
       set locked_at = now(), locked_by = $2
       from candidates, automations a, leads l
       where ar.id = candidates.id
         and a.id = ar.automation_id
         and l.id = ar.lead_id
       returning
         ar.id as run_id,
         ar.automation_id,
         a.organization_id,
         a.client_id,
         ar.lead_id,
         ar.assigned_mailbox_id,
         ar.status,
         ar.current_node_id,
         ar.waiting_for_reply,
         ar.thread_root_message_id,
         ar.last_message_id,
         ar.references_chain,
         ar.context,
         a.definition,
         a.mx_routing_enabled,
         a.plain_text_only,
         a.min_delay_minutes,
         a.max_delay_minutes,
         a.send_window_start,
         a.send_window_end,
         a.timezone,
         a.send_days,
         l.email as lead_email,
         l.first_name,
         l.last_name,
         l.company,
         l.role_title,
         l.website,
         l.custom_vars,
         l.mx_provider,
         l.status as lead_status`,
      [batchSize, WORKER_ID],
    );
    return res.rows;
  });

  let processedRuns = 0;

  for (const [index, run] of claimed.entries()) {
    if (stopping.now) {
      await query('update automation_runs set locked_at=null,locked_by=null where id=any($1::bigint[]) and locked_by=$2', [
        claimed.slice(index).map((r) => r.run_id),
        WORKER_ID,
      ]);
      break;
    }
    let reserved: { key: string; mailboxId: string } | undefined;
    try {
      const def = run.definition;
      let currNodeId: string | null = run.current_node_id || 'trigger';
      let isResumingWait = run.status === 'waiting';
      let assignedMailboxId = run.assigned_mailbox_id;
      let rootMsgId = run.thread_root_message_id;
      let lastMsgId = run.last_message_id;
      let refsChain = run.references_chain || [];
      let parked = false;

      for (let hop = 0; hop < 8; hop += 1) {
        if (!currNodeId) {
          await finishRun(run, 'end', 'reached_end');
          parked = true;
          break;
        }

        const node = getAutomationNodeById(def, currNodeId);
        if (!node) {
          await finishRun(run, 'end', 'missing_node');
          parked = true;
          break;
        }

        if (node.type === 'trigger') {
          await logStep(run.automation_id, run.run_id, node, 'completed', 'next');
          currNodeId = nextAutomationNodeId(def, node.id, 'next');
          continue;
        }

        if (node.type === 'exit') {
          await logStep(run.automation_id, run.run_id, node, 'completed', null, node.data.outcome);
          await finishRun(run, node.data.outcome, node.data.outcome === 'goal' ? 'goal_reached' : 'flow_completed');
          parked = true;
          break;
        }

        if (node.type === 'wait') {
          if (isResumingWait) {
            // Wait elapsed! For duration -> 'next'; for until_reply -> 'timeout' (if reply happened, imap-sync already moved it!)
            // A crash may lose that step. The answer itself was saved, so it still decides.
            const handle =
              node.data.mode === 'until_reply' && run.lead_status !== 'replied' ? 'timeout' : 'next';
            await logStep(run.automation_id, run.run_id, node, 'completed', handle);
            isResumingWait = false;
            currNodeId = nextAutomationNodeId(def, node.id, handle);
            continue;
          } else {
            const dur = node.data.mode === 'until_reply' ? node.data.timeout : node.data.duration;
            const wakeAt = new Date(now.getTime() + durationToMs(dur));
            await query(
              `update automation_runs
               set status = 'waiting',
                   current_node_id = $2,
                   waiting_for_reply = $3,
                   wait_until = $4,
                   next_run_at = $4,
                   assigned_mailbox_id = $5,
                   thread_root_message_id = $6,
                   last_message_id = $7,
                   references_chain = $8,
                   locked_at = null,
                   locked_by = null,
                   updated_at = now()
               where id = $1 and status in ('active','waiting')`,
              [
                run.run_id,
                node.id,
                node.data.mode === 'until_reply',
                wakeAt.toISOString(),
                assignedMailboxId,
                rootMsgId,
                lastMsgId,
                refsChain,
              ],
            );
            parked = true;
            break;
          }
        }

        if (node.type === 'condition') {
          const passed = await evaluateCondition(node.data.condition, run);
          const handle = passed ? 'yes' : 'no';
          await logStep(run.automation_id, run.run_id, node, 'completed', handle);
          currNodeId = nextAutomationNodeId(def, node.id, handle);
          continue;
        }

        if (node.type === 'split') {
          const roll = Math.random() * 100;
          const handle = roll < node.data.percentA ? 'a' : 'b';
          await logStep(run.automation_id, run.run_id, node, 'completed', handle);
          currNodeId = nextAutomationNodeId(def, node.id, handle);
          continue;
        }

        if (node.type === 'update_lead') {
          if (node.data.action === 'add_suppression') {
            const dom = extractDomainFromEmail(run.lead_email);
            await query(
              `insert into suppression_list (organization_id, client_id, email, domain, reason)
               values ($1, $2, $3, $4, 'manual') on conflict do nothing`,
              [run.organization_id, run.client_id, run.lead_email, dom],
            );
            await query(`update leads set status = 'unsubscribed', updated_at = now() where id = $1`, [
              run.lead_id,
            ]);
            await logStep(run.automation_id, run.run_id, node, 'completed', 'next', 'suppressed');
            await finishRun(run, 'unsubscribed', 'suppressed_by_flow');
            parked = true;
            break;
          } else {
            const k = (node.data.key || 'tag').trim();
            const v = (node.data.value || '').trim();
            if (k && v) {
              await query(
                `update leads
                 set custom_vars = coalesce(custom_vars, '{}'::jsonb) || jsonb_build_object($2::text, $3::text),
                     updated_at = now()
                 where id = $1`,
                [run.lead_id, k, v],
              );
              run.custom_vars = { ...(run.custom_vars || {}), [k]: v };
            }
            await logStep(run.automation_id, run.run_id, node, 'completed', 'next', `${k}=${v}`);
            currNodeId = nextAutomationNodeId(def, node.id, 'next');
            continue;
          }
        }

        if (node.type === 'webhook') {
          if (node.data.url) {
            try {
              await postWebhook(node.data.url, {
                event: node.data.eventLabel || 'overb2b.automation.step',
                automationId: run.automation_id,
                runId: run.run_id,
                nodeId: node.id,
                lead: {
                  id: run.lead_id,
                  email: run.lead_email,
                  firstName: run.first_name,
                  lastName: run.last_name,
                  company: run.company,
                  roleTitle: run.role_title,
                  mxProvider: run.mx_provider,
                },
              });
              await logStep(run.automation_id, run.run_id, node, 'completed', 'next', 'http_ok');
            } catch (e) {
              await logStep(
                run.automation_id,
                run.run_id,
                node,
                'failed',
                'next',
                e instanceof Error ? e.message.slice(0, 160) : 'webhook_err',
              );
            }
          }
          currNodeId = nextAutomationNodeId(def, node.id, 'next');
          continue;
        }

        if (node.type === 'send_email') {
          const scheduleConfig = {
            minDelayMinutes: run.min_delay_minutes,
            maxDelayMinutes: run.max_delay_minutes,
            sendWindowStart: run.send_window_start,
            sendWindowEnd: run.send_window_end,
            timezone: run.timezone,
            sendDays: run.send_days,
          };

          // Save the position first. After a failure, the steps before this message must not run again.
          // The wait is over too: an answer from now on must not skip this message.
          await query(
            `update automation_runs set current_node_id=$2,status='active',waiting_for_reply=false,wait_until=null,
               assigned_mailbox_id=$4,updated_at=now()
             where id=$1 and locked_by=$3 and status in ('active','waiting')`,
            [run.run_id, node.id, WORKER_ID, assignedMailboxId],
          );

          if (!isInsideSendWindow(now, scheduleConfig)) {
            const nextWindow = computeNextFollowUpDate(now, 0, scheduleConfig);
            await query(
              `update automation_runs
               set status = 'active', current_node_id = $2, next_run_at = $3,
                   locked_at = null, locked_by = null, updated_at = now()
               where id = $1 and status in ('active','waiting')`,
              [run.run_id, node.id, nextWindow.toISOString()],
            );
            parked = true;
            break;
          }

          const mailbox = await selectMailboxForAutomation(
            { ...run, assigned_mailbox_id: assignedMailboxId },
            node.data.preferredMxGroup,
            now,
          );
          if (!mailbox) {
            const retryAt = new Date(
              now.getTime() + computeJitterMs(run.min_delay_minutes, run.max_delay_minutes),
            );
            await query(
              `update automation_runs
               set status = 'active', current_node_id = $2, next_run_at = $3,
                   locked_at = null, locked_by = null, updated_at = now()
               where id = $1 and status in ('active','waiting')`,
              [run.run_id, node.id, retryAt.toISOString()],
            );
            parked = true;
            break;
          }

          const creds = await mailboxCredentials(mailbox);
          const vars: Record<string, string | null | undefined> = {
            ...(run.custom_vars || {}),
            email: run.lead_email,
            first_name: run.first_name,
            last_name: run.last_name,
            nome: run.first_name,
            company: run.company,
            empresa: run.company,
            role: run.role_title,
            cargo: run.role_title,
            role_title: run.role_title,
            website: run.website,
            sender_name: mailbox.display_name,
          };

          const rendered = renderColdEmail(node.data.subject, node.data.bodyText, vars, {
            plainTextOnly: run.plain_text_only && node.data.plainTextOnly,
          });

          const shouldThread = Boolean(node.data.isReplyInThread && lastMsgId);
          const replyHeaders = shouldThread
            ? buildReplyHeaders({
                rootMessageId: rootMsgId,
                lastMessageId: lastMsgId,
                referencesChain: refsChain,
              })
            : {};
          const finalSubject = shouldThread
            ? buildReplySubject(
                (await threadSubject(run.organization_id, mailbox.id, rootMsgId)) || rendered.subject,
              )
            : rendered.subject;

          if (run.lead_status === 'replied') {
            await finishRun(run, 'replied', 'lead_replied');
            parked = true;
            break;
          }
          const reservation = await reserveDispatch({
            kind: 'flow', id: run.run_id, step: node.id, worker: WORKER_ID,
            organizationId: run.organization_id, clientId: run.client_id, leadId: run.lead_id,
            email: run.lead_email, mailboxId: mailbox.id,
          });
          if (!reservation) {
            // A loop in the flow can revisit a message this contact already received. Move on, never repeat it.
            const repeated = await query(
              'select 1 from outreach_dispatches where action_key=$1 and sent_at is not null',
              [['flow', run.run_id, node.id].join(':')],
            );
            if (repeated.rowCount) {
              await logStep(run.automation_id, run.run_id, node, 'skipped', 'next', 'already_sent');
              currNodeId = nextAutomationNodeId(def, node.id, 'next');
              if (currNodeId && (await hasUnsentEmail(def, currNodeId, run.run_id))) continue;
              // Nothing new to say. A circle of waits would hold this contact and the company forever.
              await finishRun(run, 'end', currNodeId ? 'loop_finished' : 'reached_end');
              parked = true;
              break;
            }
            await query(
              `update automation_runs set locked_at=null,locked_by=null,current_node_id=$3,
                 last_error='Envio retido. Confira a elegibilidade e as reservas de envio.',
                 next_run_at=now()+interval '15 minutes'
               where id=$1 and locked_by=$2`, [run.run_id, WORKER_ID, node.id],
            );
            parked = true;
            break;
          }
          reserved = { key: reservation.key, mailboxId: mailbox.id };
          const sendRes = await sendPlainTextEmail({
            messageId: reservation.messageId,
            fromEmail: mailbox.email,
            fromName: mailbox.display_name,
            toEmail: run.lead_email,
            subject: finalSubject,
            bodyText: rendered.bodyText,
            credentials: creds,
            inReplyTo: replyHeaders.inReplyTo,
            references: replyHeaders.references,
          });

          assignedMailboxId = mailbox.id;
          rootMsgId = rootMsgId || sendRes.messageId;
          lastMsgId = sendRes.messageId;
          refsChain = Array.from(new Set([...refsChain, rootMsgId, sendRes.messageId]));

          await withTransaction(async (tx) => {
            await tx.query(
              'update outreach_dispatches set sent_at=now(),simulated=$2 where action_key=$1',
              [reservation.key, sendRes.simulated],
            );
            await tx.query(
              `update mailboxes
               set sent_today = sent_today + 1, sent_total = sent_total + 1,
                   status = case when status = 'ready' then 'active' else status end, last_sent_at = now(),
                   send_retry_at = null, last_error = case when last_error like 'IMAP:%' then last_error end,
                   updated_at = now()
               where id = $1`,
              [mailbox.id],
            );

            const existingThread = await tx.query<{ id: string }>(
              `select id from threads
               where organization_id = $1 and mailbox_id = $2 and root_message_id = $3 and client_id=$4
               limit 1`,
              [run.organization_id, mailbox.id, rootMsgId, run.client_id],
            );
            let threadId = existingThread.rows[0]?.id;
            if (!threadId) {
              const tRes = await tx.query<{ id: string }>(
                `insert into threads (
                   organization_id, client_id, mailbox_id, lead_id,
                   contact_email, contact_name, subject, root_message_id, last_message_id, references_chain,
                   is_unread, last_message_at
                 ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, false, now())
                 returning id`,
                [
                  run.organization_id,
                  run.client_id,
                  mailbox.id,
                  run.lead_id,
                  run.lead_email,
                  [run.first_name, run.last_name].filter(Boolean).join(' ') || run.lead_email,
                  finalSubject,
                  rootMsgId,
                  lastMsgId,
                  refsChain,
                ],
              );
              threadId = tRes.rows[0].id;
            } else {
              await tx.query(
                `update threads set last_message_id = $2, references_chain = $3, last_message_at = now() where id = $1`,
                [threadId, lastMsgId, refsChain],
              );
            }

            await tx.query(
              `insert into messages (
                 thread_id, organization_id, mailbox_id, direction, from_email, to_email,
                 subject, body_text, message_id, in_reply_to, sent_at
               ) values ($1, $2, $3, 'outbound', $4, $5, $6, $7, $8, $9, now())`,
              [
                threadId,
                run.organization_id,
                mailbox.id,
                mailbox.email,
                run.lead_email,
                finalSubject,
                rendered.bodyText,
                sendRes.messageId,
                replyHeaders.inReplyTo ?? null,
              ],
            );

            await tx.query(
              `insert into daily_stats (organization_id, client_id, mailbox_id, stat_date, emails_sent)
               values ($1, $2, $3, current_date, 1)
               on conflict (mailbox_id, stat_date)
               do update set emails_sent = daily_stats.emails_sent + 1`,
              [run.organization_id, run.client_id, mailbox.id],
            );
            // Persist the position with the delivery. A later failure must not return to this message.
            await tx.query(
              `update automation_runs set current_node_id=coalesce($2,current_node_id),assigned_mailbox_id=$3,
                 thread_root_message_id=$4,last_message_id=$5,references_chain=$6,status='active',
                 last_error=null,send_failures=0 where id=$1 and status in ('active','waiting')`,
              [run.run_id, nextAutomationNodeId(def, node.id, 'next'), mailbox.id, rootMsgId, lastMsgId, refsChain],
            );
          });
          reserved = undefined;

          await logStep(run.automation_id, run.run_id, node, 'completed', 'next', mailbox.email);
          currNodeId = nextAutomationNodeId(def, node.id, 'next');
          continue;
        }
      }

      if (!parked) {
        const nextJitter = new Date(
          now.getTime() + computeJitterMs(run.min_delay_minutes, run.max_delay_minutes),
        );
        await query(
          `update automation_runs
           set status = 'active',
               current_node_id = $2,
               assigned_mailbox_id = $3,
               thread_root_message_id = $4,
               last_message_id = $5,
               references_chain = $6,
               next_run_at = $7,
               locked_at = null,
               locked_by = null,
               updated_at = now()
           where id = $1 and status in ('active','waiting')`,
          [run.run_id, currNodeId, assignedMailboxId, rootMsgId, lastMsgId, refsChain, nextJitter.toISOString()],
        );
      }

      processedRuns += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[AutomationEngine] Falha no run ${run.run_id}:`, msg);
      await settleFailure({
        error: err,
        ...reserved,
        kind: 'flow',
        id: run.run_id,
        organizationId: run.organization_id,
        clientId: run.client_id,
        email: run.lead_email,
      }).catch((e) =>
        console.error('[AutomationEngine] Falha não registrada:', e instanceof Error ? e.message : e),
      );
    }
  }

  return processedRuns;
}

/**
 * Called by imap-sync when a real human reply arrives from a lead.
 * - If the lead is waiting on a `wait(until_reply)` node, wakes the run immediately along the `'next'` (Respondeu) branch!
 * - Otherwise, if the automation has `stop_on_reply = true`, cleanly marks the run completed (`outcome = 'replied'`).
 */
export async function notifyAutomationLeadReplied(
  organizationId: string,
  leadId: string,
): Promise<void> {
  const res = await query<{
    id: string;
    automation_id: string;
    current_node_id: string | null;
    waiting_for_reply: boolean;
    stop_on_reply: boolean;
    definition: AutomationDefinition;
  }>(
    `select ar.id, ar.automation_id, ar.current_node_id, ar.waiting_for_reply,
            a.stop_on_reply, a.definition
     from automation_runs ar
     join automations a on a.id = ar.automation_id
     where ar.organization_id = $1
       and ar.lead_id = $2
       and ar.status in ('active', 'waiting')`,
    [organizationId, leadId],
  );

  for (const r of res.rows) {
    if (r.waiting_for_reply && r.current_node_id) {
      const node = getAutomationNodeById(r.definition, r.current_node_id);
      const nextId = nextAutomationNodeId(r.definition, r.current_node_id, 'next');
      if (node) {
        await logStep(r.automation_id, r.id, node, 'completed', 'next', 'reply_received');
      }
      await query(
        `update automation_runs
         set status = 'active',
             waiting_for_reply = false,
             wait_until = null,
             current_node_id = $2,
             next_run_at = now(),
             updated_at = now()
         where id = $1 and status in ('active','waiting') and waiting_for_reply`,
        [r.id, nextId],
      );
    } else if (r.stop_on_reply) {
      await query(
        `update automation_runs
         set status = 'completed',
             outcome = 'replied',
             exit_reason = 'lead_replied',
             waiting_for_reply = false,
             finished_at = now(),
             updated_at = now()
         where id = $1`,
        [r.id],
      );
      await query(
        `update automations set completed_count = completed_count + 1, updated_at = now() where id = $1`,
        [r.automation_id],
      );
    }
  }
}
