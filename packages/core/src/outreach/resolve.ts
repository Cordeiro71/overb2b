import { withTransaction } from '../db/pool.js';
import { computeNextFollowUpDate } from '../email/jitter.js';
import { nextAutomationNodeId, type AutomationDefinition } from '../automations/definition.js';

/**
 * Closes a delivery whose acknowledgement was lost, after a person checked the sent folder.
 * Not delivered: the reservation is released and the contact returns to the queue.
 * Delivered: the sequence advances exactly as if the confirmation had arrived.
 */
export async function resolveDispatch(
  organizationId: string,
  key: string,
  delivered: boolean,
): Promise<boolean> {
  return withTransaction(async (tx) => {
    const {
      rows: [d],
    } = await tx.query(
      `select d.*,l.email,l.client_id,concat_ws(' ',l.first_name,l.last_name) contact,m.email sender
       from outreach_dispatches d join leads l on l.id=d.lead_id join mailboxes m on m.id=d.mailbox_id
       where d.action_key=$1 and l.organization_id=$2 and m.organization_id=$2
         and d.sent_at is null and d.uncertain_at is not null for update of d`,
      [key, organizationId],
    );
    if (!d) return false;
    if (!delivered) {
      await tx.query('delete from outreach_dispatches where action_key=$1', [key]);
      await tx.query(
        `update campaign_leads set next_send_at=now(),last_error=null,locked_at=null,locked_by=null,updated_at=now()
         where id=$1 and status in ('queued','in_progress')`,
        [d.campaign_lead_id],
      );
      await tx.query(
        `update automation_runs set next_run_at=now(),last_error=null,locked_at=null,locked_by=null,updated_at=now()
         where id=$1 and status in ('active','waiting')`,
        [d.run_id],
      );
      return true;
    }

    await tx.query(
      'update outreach_dispatches set sent_at=created_at,uncertain_at=null,simulated=false where action_key=$1',
      [key],
    );
    await tx.query('update mailboxes set sent_total=sent_total+1,updated_at=now() where id=$1', [
      d.mailbox_id,
    ]);
    await tx.query(
      `insert into daily_stats (organization_id,client_id,mailbox_id,stat_date,emails_sent)
       values ($1,$2,$3,$4::timestamptz::date,1) on conflict (mailbox_id,stat_date)
       do update set emails_sent=daily_stats.emails_sent+1`,
      [organizationId, d.client_id, d.mailbox_id, d.created_at],
    );

    const root = async (current: string | null, subject: string, campaign: string | null) => {
      const id = d.smtp_message_id as string | null;
      const first = current || id;
      const found = await tx.query(
        'select id from threads where organization_id=$1 and mailbox_id=$2 and client_id=$3 and root_message_id=$4 limit 1',
        [organizationId, d.mailbox_id, d.client_id, first],
      );
      const thread: string =
        found.rows[0]?.id ??
        (
          await tx.query(
            `insert into threads (organization_id,client_id,mailbox_id,lead_id,campaign_id,contact_email,contact_name,
               subject,root_message_id,last_message_id,references_chain,is_unread,last_message_at)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,array_remove(array[$10::text],null),false,$11) returning id`,
            [
              organizationId,
              d.client_id,
              d.mailbox_id,
              d.lead_id,
              campaign,
              d.email,
              d.contact || d.email,
              subject,
              first,
              id,
              d.created_at,
            ],
          )
        ).rows[0].id;
      if (found.rowCount)
        await tx.query(
          `update threads set last_message_id=coalesce($2,last_message_id),
             references_chain=case when $2::text is null then references_chain else array_append(references_chain,$2) end,
             last_message_at=greatest(last_message_at,$3),updated_at=now() where id=$1`,
          [thread, id, d.created_at],
        );
      await tx.query(
        `insert into messages (thread_id,organization_id,mailbox_id,direction,from_email,to_email,subject,body_text,message_id,sent_at)
         values ($1,$2,$3,'outbound',$4,$5,$6,'[Envio confirmado manualmente. O texto está na pasta Enviados da caixa.]',$7,$8)
         on conflict do nothing`,
        [thread, organizationId, d.mailbox_id, d.sender, d.email, subject, id, d.created_at],
      );
      return { first, id };
    };

    if (d.campaign_lead_id) {
      const {
        rows: [job],
      } = await tx.query(
        `select cl.*,c.min_delay_minutes,c.max_delay_minutes,c.send_window_start,c.send_window_end,c.timezone,c.send_days
         from campaign_leads cl join campaigns c on c.id=cl.campaign_id where cl.id=$1 for update of cl`,
        [d.campaign_lead_id],
      );
      const step = Number(key.split(':').at(-1));
      const { rows: steps } = await tx.query(
        'select step_order,delay_days,subject_template from campaign_steps where campaign_id=$1 and step_order>=$2 order by step_order limit 2',
        [job.campaign_id, step],
      );
      const current = steps.find((s) => s.step_order === step);
      const next = steps.find((s) => s.step_order > step);
      const ids = await root(
        job.thread_root_message_id,
        current?.subject_template || 'Mensagem enviada',
        job.campaign_id,
      );
      const due = next
        ? computeNextFollowUpDate(new Date(d.created_at), next.delay_days, {
            minDelayMinutes: job.min_delay_minutes,
            maxDelayMinutes: job.max_delay_minutes,
            sendWindowStart: job.send_window_start,
            sendWindowEnd: job.send_window_end,
            timezone: job.timezone,
            sendDays: job.send_days,
          })
        : new Date();
      await tx.query(
        `update campaign_leads set assigned_mailbox_id=$2,last_sent_at=$3,thread_root_message_id=$4,last_message_id=$5,
           references_chain=array_append(references_chain,$5::text),current_step=coalesce($6,current_step),
           next_send_at=$7,status=case when status not in ('queued','in_progress') then status
             when $6::int is null then 'completed' else 'in_progress' end,
           locked_at=null,locked_by=null,last_error=null,updated_at=now() where id=$1`,
        [job.id, d.mailbox_id, d.created_at, ids.first, ids.id, next?.step_order ?? null, due],
      );
    } else {
      const {
        rows: [run],
      } = await tx.query(
        `select r.*,a.definition from automation_runs r join automations a on a.id=r.automation_id
         where r.id=$1 for update of r`,
        [d.run_id],
      );
      const definition = run.definition as AutomationDefinition;
      const nodeId = key.split(':').slice(2).join(':');
      const node = definition.nodes.find((n) => n.id === nodeId);
      const subject = node?.type === 'send_email' ? node.data.subject : 'Mensagem enviada';
      const ids = await root(run.thread_root_message_id, subject, null);
      const next = nextAutomationNodeId(definition, nodeId, 'next');
      await tx.query(
        `update automation_runs set assigned_mailbox_id=$2,thread_root_message_id=$3,last_message_id=$4,
           references_chain=array_append(references_chain,$4::text),current_node_id=coalesce($5,current_node_id),
           status=case when status not in ('active','waiting') then status when $5::text is null then 'completed' else 'active' end,
           outcome=case when status in ('active','waiting') and $5::text is null then 'end' else outcome end,
           finished_at=case when $5::text is null then coalesce(finished_at,now()) else finished_at end,
           next_run_at=now(),locked_at=null,locked_by=null,last_error=null,updated_at=now() where id=$1`,
        [run.id, d.mailbox_id, ids.first, ids.id, next],
      );
    }
    return true;
  });
}
