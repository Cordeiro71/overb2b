import { withTransaction } from '@overb2b/core';

// Recheck only the affected leads, including imports verified after their MX lookup.
export async function enrollImports(org: string, leadIds: string[]) {
  if (!leadIds.length) return;
  await withTransaction(async (tx) => {
    // The same order as the manual enrollment. Two at once would put a contact twice in the flow.
    await tx.query(
      `select id from automations where organization_id=$1 and status='active' and trigger_kind='lead_imported'
       order by id for update`,
      [org],
    );
    await tx.query(
      'select id from leads where organization_id=$1 and id=any($2::bigint[]) order by id for update',
      [org, leadIds],
    );
    await tx.query(
      `with added as (
         insert into automation_runs (automation_id,organization_id,client_id,lead_id,current_node_id)
         select a.id,a.organization_id,a.client_id,l.id,'trigger'
         from outreach_eligible l join automations a
           on a.client_id=l.client_id and a.organization_id=l.organization_id
         where l.organization_id=$1 and l.id=any($2::bigint[])
           and a.status='active' and a.trigger_kind='lead_imported' and a.created_at<=l.imported_at
           and exists (
             select 1 from jsonb_array_elements(a.definition->'nodes') n
             where n->>'type'='trigger'
               and (coalesce(n#>>'{data,trigger,mxFilter}','all') in ('all',l.mx_provider)
                 or n#>>'{data,trigger,mxFilter}'='other' and coalesce(l.mx_provider,'') not in ('google','microsoft'))
           )
           and not exists (select 1 from automation_runs r where r.automation_id=a.id and r.lead_id=l.id)
         returning automation_id
       )
       update automations a set entered_count=entered_count+n.total,updated_at=now()
       from (select automation_id,count(*)::int total from added group by automation_id) n
       where a.id=n.automation_id`,
      [org, leadIds],
    );
  });
}
