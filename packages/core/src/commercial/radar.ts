import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { query } from '../db/pool.js';
import { splitCsvLine } from '../email/csv.js';
import { intent, comparison, type Signal, type Sample } from './model.js';
export class CommercialError extends Error {}
export function readMarket(csv: string) {
  const lines = csv
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/);
  if (lines.length < 2 || lines.length > 2001)
    throw new CommercialError('Selecione de 1 a 2.000 empresas por arquivo.');
  const sep = lines[0].includes(';') ? ';' : ',';
  const header = splitCsvLine(lines.shift()!, sep).map((h) => h.toLowerCase());
  if (!header.includes('cnpj')) throw new CommercialError('O arquivo precisa da coluna cnpj.');
  return lines.map((line, i) => {
    const cells = splitCsvLine(line, sep);
    const get = (...keys: string[]) =>
      keys
        .map((k) => cells[header.indexOf(k)])
        .find(Boolean)
        ?.slice(0, 200) || '';
    const name = get('nome_exibicao', 'empresa', 'nome_fantasia', 'razao_social');
    const date = get('data_inicio_atividade', 'abertura');
    if (
      !name ||
      cells.length !== header.length ||
      (date && (!/^\d{4}-\d\d-\d\d$/.test(date) || new Date(date).toJSON()?.slice(0, 10) !== date))
    )
      throw new CommercialError('Confira nome, colunas e data de abertura na linha ' + (i + 2) + '.');
    return {
      cnpj: get('cnpj'),
      name,
      segment: get('desc_cnae_principal', 'setor', 'cnae'),
      region: get('sigla_uf', 'uf', 'regiao', 'municipio'),
      size: get('porte'),
      date: date || null,
    };
  });
}

export async function importMarket(
  tx: PoolClient,
  org: string,
  client: string,
  source: string,
  version: string,
  csv: string,
  apply: boolean,
) {
  return importMarketRows(tx, org, client, source, version, readMarket(csv), apply);
}

export async function importMarketRows(
  tx: PoolClient,
  org: string,
  client: string,
  source: string,
  version: string,
  rows: ReturnType<typeof readMarket>,
  apply: boolean,
  municipality?: string,
) {
  const args = [org, client, JSON.stringify(rows)];
  const candidates = `with data as (
   select *,cnpj_root_if_valid(cnpj) root from jsonb_to_recordset($3::jsonb) as x(cnpj text,name text,segment text,region text,size text,date date)
 ), unique_rows as (select distinct on (root) * from data where root is not null order by root,cnpj,name)`;
  const {
    rows: [counts],
  } = await tx.query(
    candidates +
      ` select count(*)::int valid,count(r.company_id)::int known,
  count(distinct l.id)::int linked from unique_rows d
  left join companies c on c.organization_id=$1 and c.client_id=$2 and c.cnpj_root=d.root
  left join radar_accounts r on r.company_id=c.id
  left join lateral (select id from leads where company_id=c.id and client_id=$2 limit 1) l on true`,
    args,
  );
  if (apply) {
    await tx.query(
      candidates +
        `, saved as (
   insert into companies(organization_id,client_id,name,cnpj_root) select $1,$2,name,root from unique_rows
   on conflict(organization_id,client_id,cnpj_root) do update set name=companies.name returning id,cnpj_root
  ) insert into radar_accounts(organization_id,client_id,company_id,segment,region,size_band,source,source_version,established,market_municipality)
    select $1,$2,s.id,d.segment,d.region,d.size,$4,$5,d.date,$6 from saved s join unique_rows d on d.root=s.cnpj_root
    on conflict(company_id) do nothing`,
      [...args, source, version, municipality ?? null],
    );
  }
  return {
    total: rows.length,
    added: counts.valid - counts.known,
    known: counts.known,
    skipped: rows.length - counts.valid,
    linked: counts.linked,
  };
}
export const eventKey = (...parts: string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');

export async function radar(org: string, client: string) {
  const { rows } = await query<
    Sample & { eligible: boolean; name: string; events: Signal[]; [key: string]: any }
  >(
    `
 select r.company_id,c.name,c.cnpj_root,r.segment,r.region,r.size_band,r.source,r.source_version,r.established,r.market_municipality,
 (select t.id::text from threads t join leads l on t.lead_id=l.id where t.organization_id=$1 and t.client_id=$2 and l.company_id=c.id order by t.last_message_at desc nulls last,t.id desc limit 1) thread_id,
 r.site,r.keyword,r.checked_at,r.check_error,r.lead_id,r.valid_until,r.proof,r.offer,
 exists(select 1 from outreach_eligible where id=r.lead_id and company_id=r.company_id) eligible,
 (select json_agg(json_build_object('id',l.id::text,'email',l.email,'role',l.role_title,'verified',l.validation_status='valid' and l.validation_provider in ('millionverifier','reoon'),'status',l.status))
    from leads l where l.client_id=$2 and l.company_id=c.id) contacts,
 (select json_agg(e order by occurred_at desc) from (
    select id::text,kind,evidence,source,decision,occurred_at from commercial_events where company_id=c.id and client_id=$2
    order by occurred_at desc limit 30) e) events,
 (select min(x.sent_at) from outreach_dispatches x join leads l on x.lead_id=l.id where l.company_id=c.id and x.simulated is not true) first_touch,
 -- The lateral keeps the thread index usable. Joining the view directly scans every message per company.
 (select min(x.at) from leads l join threads t on t.lead_id=l.id
    cross join lateral (select min(m.sent_at) at from conversation_messages m where m.thread_id=t.id) x
    where l.company_id=c.id and t.client_id=$2) first_mail,
 r.captured_at,
 (select min(at_time) from commercial_outcomes where company_id=c.id and kind='qualified') qualified,
 (select max(at_time) from commercial_outcomes where company_id=c.id and kind='lost') lost,
 (select max(at_time) from commercial_outcomes where company_id=c.id and kind='won') won,
 (select coalesce(sum(cost),0)::bigint from commercial_events where company_id=c.id and decision='confirmed' and occurred_at>=now()-interval '90 days') cost,
 (select coalesce(sum(e.cost),0)::bigint from commercial_events e where e.company_id=c.id and e.kind='media'
    and e.decision='confirmed' and e.occurred_at between now()-interval '90 days' and now()-interval '14 days'
    and not exists(select 1 from commercial_outcomes o where o.company_id=c.id and o.at_time>=e.occurred_at
      and o.kind in ('positive','qualified','proposal','won'))
    and not exists(select 1 from commercial_events f where f.company_id=c.id and f.decision='confirmed'
      and f.kind in ('interest','callback','proposal_request') and f.occurred_at>=e.occurred_at)) idle_media,
 (select max(o.at_time) from commercial_outcomes o where o.company_id=c.id and kind='proposal'
    and o.at_time>=now()-interval '90 days' and not exists(select 1 from commercial_outcomes closed
     where closed.company_id=c.id and closed.kind in ('lost','won') and closed.at_time>=o.at_time)) open_proposal,
 (select max(d.sent_at) from outreach_dispatches d join leads l on l.id=d.lead_id where l.company_id=c.id) last_touch
 from radar_accounts r join companies c on c.id=r.company_id where r.organization_id=$1 and r.client_id=$2`,
    [org, client],
  );
  for (const r of rows) {
    const first = [r.first_touch, r.first_mail].filter(Boolean).sort((a, b) => a - b)[0];
    const end = first && first.getTime() + 30 * 86400000;
    r.outcome =
      first && first >= r.captured_at && end <= Date.now()
        ? r.qualified && r.qualified >= first && r.qualified <= end
          ? 'qualified'
          : r.lost && r.lost >= first && r.lost <= end
            ? 'lost'
            : null
        : null;
  }
  const match = comparison(rows);
  return rows
    .map((r) => {
      const events = (r.events || []).map((e) => ({ ...e, occurred_at: new Date(e.occurred_at) }));
      const score = intent(events);
      const first = [r.first_touch, r.first_mail].filter(Boolean).sort((a, b) => a - b)[0];
      const history = first && first >= r.captured_at && first.getTime() + 90 * 86400000 <= Date.now();
      const within = (date: Date) =>
        history && date && date >= first && date.getTime() <= first.getTime() + 90 * 86400000;
      const saleOutcome = within(r.won) ? 'won' : within(r.lost) ? 'lost' : null;
      return {
        ...r,
        events,
        score,
        saleOutcome,
        similar: !r.first_mail && !r.first_touch ? match(r) : null,
      };
    })
    .sort(
      (a, b) =>
        b.score.score - a.score.score ||
        Number(b.eligible) - Number(a.eligible) ||
        String(a.name).localeCompare(String(b.name)),
    );
}
