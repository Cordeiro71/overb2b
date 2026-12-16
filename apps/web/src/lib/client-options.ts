import { query } from '@overb2b/core';

export interface ClientOption {
  id: string;
  name: string;
  status: string;
}

// Keep the navigation payload independent of lead counts, credentials and client notes.
export async function navigationOptions(org: string) {
  const result = await query<{ name: string; clients: ClientOption[] }>(
    `select o.name,
        coalesce((select json_agg(json_build_object('id',c.id::text,'name',c.name,'status',c.status)
                                     order by c.created_at desc,c.id desc)
                  from clients c where c.organization_id=o.id), '[]'::json) clients
       from organizations o where o.id=$1`,
    [org],
  );
  return result.rows[0] ?? { name: 'OverB2B', clients: [] };
}
