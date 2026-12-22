import type { PoolClient } from 'pg';
import { CommercialError } from './radar.js';
import { splitCsvLine } from '../email/csv.js';
import { z } from 'zod';

const kinds = { venda: 'won', perda: 'lost', midia: 'media', proposta: 'proposal' } as const;
const timestamp = z.string().datetime({ offset: true });
export async function importOutcomes(
  tx: PoolClient,
  org: string,
  client: string,
  actor: string,
  csv: string,
  apply: boolean,
) {
  const lines = csv
    .trim()
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/);
  if (lines.shift() !== 'id;cnpj;tipo;data;centavos;referencia' || !lines.length || lines.length > 2000)
    throw new CommercialError('Use o modelo de eventos com até 2.000 registros.');
  const ids = new Set<string>();
  const data = lines.map((line, index) => {
    const fields = splitCsvLine(line, ';');
    const [id, cnpj, type, at, cents, evidence] = fields;
    const kind = kinds[type as keyof typeof kinds];
    if (
      fields.length !== 6 ||
      !id ||
      id.length > 120 ||
      ids.has(id) ||
      !Object.hasOwn(kinds, type) ||
      !timestamp.safeParse(at).success ||
      Date.parse(at) > Date.now() ||
      Date.parse(at) < Date.now() - 90 * 86400000 ||
      !/^\d{1,10}$/.test(cents) ||
      Number(cents) > 2000000000 ||
      ['media', 'won'].includes(kind) !== Number(cents) > 0 ||
      !evidence ||
      evidence.length > 240
    )
      throw new CommercialError(
        'Confira ID único, tipo, data, valor e referência na linha ' + (index + 2) + '.',
      );
    ids.add(id);
    return {
      id,
      cnpj,
      kind,
      at,
      evidence,
      cost: kind === 'media' ? Number(cents) : 0,
      revenue: kind === 'won' ? Number(cents) : 0,
    };
  });
  const {
    rows: [profile],
  } = await tx.query(
    'select offer,budget from commercial_profiles where organization_id=$1 and client_id=$2 for update',
    [org, client],
  );
  if (!profile) throw new CommercialError('Configure a oferta antes de importar eventos.');
  const params = [org, client, JSON.stringify(data)];
  const base = `with incoming as (
 select x.*,r.company_id,e.id existing, (e.company_id,e.kind,e.occurred_at,e.evidence,e.cost,e.value_cents) is distinct from
 (r.company_id,x.kind,x.at,x.evidence,x.cost,x.revenue) changed
 from jsonb_to_recordset($3::jsonb) x(id text,cnpj text,kind text,at timestamptz,evidence text,cost int,revenue int)
 left join companies c on c.organization_id=$1 and c.client_id=$2 and c.cnpj_root=cnpj_root_if_valid(x.cnpj)
 left join radar_accounts r on r.company_id=c.id
 left join commercial_events e on e.client_id=$2 and e.source='csv' and e.external_id=x.id)`;
  const {
    rows: [report],
  } = await tx.query(
    base +
      ` select count(*) filter(where existing is null)::int added,
 count(*) filter(where existing is not null)::int known,
 min(id) filter(where company_id is null or existing is not null and changed) invalid,
 coalesce(sum(cost) filter(where existing is null),0) cost,coalesce(sum(revenue) filter(where existing is null),0) revenue,
 (select coalesce(sum(cost),0) from commercial_events where client_id=$2 and recorded_at>=now()-interval '90 days') spent from incoming`,
    params,
  );
  if (report.invalid)
    throw new CommercialError(
      'Confira a empresa no Radar ou o ID já usado com outros dados no registro ' + report.invalid + '.',
    );
  // Sales and losses cost nothing and always fit.
  if (Number(report.cost) > 0 && Number(report.spent) + Number(report.cost) > profile.budget)
    throw new CommercialError('O lote excede o teto de gastos de 90 dias do cliente.');
  if (apply)
    await tx.query(
      base +
        ` insert into commercial_events(organization_id,client_id,company_id,actor_id,source,external_id,kind,evidence,occurred_at,offer,cost,value_cents,decision)
 select $1,$2,company_id,$4,'csv',id,kind,evidence,at,$5,cost,revenue,'confirmed' from incoming where existing is null`,
      [...params, actor, profile.offer],
    );
  return report;
}
