import { arm, generateMessageId, withTransaction } from '@overb2b/core';

type Dispatch = {
  organizationId: string;
  clientId: string;
  leadId: string;
  mailboxId: string;
  worker: string;
  email: string;
} & ({ kind: 'campaign'; id: string; step: number } | { kind: 'flow'; id: string; step: string });

/**
 * Both schedulers claim jobs independently. Serialize their final decision on
 * the company (or individual lead if unlinked) and re-read eligibility after locking.
 * Never keep a database transaction open across SMTP.
 */
export async function reserveDispatch(
  input: Dispatch,
): Promise<{ key: string; messageId: string; variant?: string } | null> {
  const { organizationId, clientId, leadId, mailboxId, id, step, worker, email } = input;
  const campaign = input.kind === 'campaign';
  const key = [input.kind, id, step].join(':');
  return withTransaction(async (tx) => {
    // Same lock order as IMAP (mailbox, company, lead).
    await tx.query('select id from mailboxes where id=$1 and organization_id=$2 for update', [
      mailboxId,
      organizationId,
    ]);
    const {
      rows: [lead],
    } = await tx.query(
      'select company_id from leads where organization_id=$1 and client_id=$2 and id=$3',
      [organizationId, clientId, leadId],
    );
    if (!lead) return null;
    if (lead.company_id) {
      await tx.query('select id from companies where id=$1 for update', [lead.company_id]);
    }
    await tx.query('select id from leads where id=$1 for update', [leadId]);
    const ready = await tx.query(
      `select l.id,m.email as sender from outreach_eligible l
       join organizations o on o.id=l.organization_id
       join mailboxes m on m.organization_id=l.organization_id and (m.client_id=l.client_id or m.client_id is null)
       where l.id=$1 and l.organization_id=$2 and l.client_id=$3 and l.company_id is not distinct from $4
         and l.email=$5 and coalesce(o.overroi_account_status,'active')<>'blocked' and o.plan_active
         and m.id=$6 and m.status in ('ready','active') and m.archived_at is null and m.sent_today<m.daily_limit`,
      [leadId, organizationId, clientId, lead.company_id, email, mailboxId],
    );
    if (!ready.rowCount) return null;
    const cap = await tx.query(
      `select p.cooldown from commercial_profiles p join outreach_dispatches d on true
      join leads l on l.id=d.lead_id and l.client_id=p.client_id
      where p.client_id=$1 and (l.id=$2 or l.company_id=$3)
      group by p.cooldown,p.weekly_cap having max(d.sent_at)>now()-p.cooldown*interval '1 day'
        or count(*) filter(where d.sent_at>now()-interval '7 days')>=p.weekly_cap`,
      [clientId, leadId, lead.company_id],
    );
    if (cap.rowCount) return null;
    const current = campaign
      ? await tx.query(
          `select cl.id from campaign_leads cl join campaigns c on c.id=cl.campaign_id
           where cl.id=$1 and cl.lead_id=$2 and cl.locked_by=$3 and cl.current_step=$4
             and c.organization_id=$5 and c.client_id=$6 and c.status='active'
             and cl.status in ('queued','in_progress')`,
          [id, leadId, worker, step, organizationId, clientId],
        )
      : await tx.query(
          `select r.id from automation_runs r join automations a on a.id=r.automation_id
           where r.id=$1 and r.lead_id=$2 and r.locked_by=$3 and r.status in ('active','waiting')
             and a.organization_id=$4 and a.client_id=$5 and a.status='active'
             and r.organization_id=$4 and r.client_id=$5`,
          [id, leadId, worker, organizationId, clientId],
        );
    if (!current.rowCount) return null;

    const other = await tx.query(
      `select 1 from outreach_dispatches d join leads l on l.id=d.lead_id
       left join campaign_leads cl on cl.id=d.campaign_lead_id
       left join automation_runs ar on ar.id=d.run_id
       where (l.id=$1 or l.company_id=$2)
         and (d.sent_at is null or
           -- A closed campaign or an archived flow never writes again, so it holds nobody.
           (cl.status in ('queued','in_progress') and cl.id is distinct from $3
             and exists(select 1 from campaigns where id=cl.campaign_id and status<>'completed')) or
           (ar.status in ('active','waiting') and ar.id is distinct from $4
             and exists(select 1 from automations where id=ar.automation_id and status<>'archived')))
       limit 1`,
      [leadId, lead.company_id, campaign ? id : null, campaign ? null : id],
    );
    if (other.rowCount) return null;
    let variant: string | undefined;
    if (input.kind === 'campaign' && input.step === 1) {
      const {
        rows: [cp],
      } = await tx.query(
        `select c.id,c.daily_max_leads,c.timezone,p.variant,p.control_body,p.ended_at from campaigns c
        join campaign_leads cl on cl.campaign_id=c.id left join commercial_plans p on p.campaign_id=c.id where cl.id=$1 for update of c`,
        [id],
      );
      const used = await tx.query(
        `select count(*)::int n from outreach_dispatches d join campaign_leads cl on cl.id=d.campaign_lead_id
       where cl.campaign_id=$1 and d.action_key like 'campaign:%:1' and (d.created_at at time zone $2)::date=(now() at time zone $2)::date`,
        [cp.id, cp.timezone],
      );
      if (used.rows[0].n >= cp.daily_max_leads) return null;
      if (cp.variant && !cp.ended_at && lead.company_id) {
        const allocation = arm(cp.id, lead.company_id);
        await tx.query(
          `insert into commercial_trials(organization_id,client_id,campaign_id,company_id,arm)
         values($1,$2,$3,$4,$5) on conflict do nothing`,
          [organizationId, clientId, cp.id, lead.company_id, allocation],
        );
        variant = allocation === 'B' ? cp.variant : cp.control_body || undefined;
      }
    }
    const messageId = generateMessageId(ready.rows[0].sender);
    // Serialize by the index, but let an unconfirmed delivery hold only its own contact.
    const inserted = await tx.query(
      `insert into outreach_dispatches (action_key,lead_id,mailbox_id,campaign_lead_id,run_id,smtp_message_id)
       values ($1,$2,$3,$4,$5,$6) on conflict do nothing`,
      [key, leadId, mailboxId, campaign ? id : null, campaign ? null : id, messageId],
    );
    return inserted.rowCount ? { key, messageId, variant } : null;
  });
}
