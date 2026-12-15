import { alreadyQualified, completeMeeting } from '@/lib/meetings';
import { z } from 'zod';
import {
  query,
  withTransaction,
  CommercialError,
  importOutcomes,
  importMarket,
  radar,
  pilotMetrics,
  todayQueue,
  observe,
  campaignStudy,
  simulate,
  encryptJson,
  plan,
  briefing,
} from '@overb2b/core';
import { requireSession, handleApiError } from '@/lib/auth';

const id = z.string().regex(/^[1-9]\d{0,17}$/);
const word = z.string().trim().min(1).max(240);
const num = z.number().int().min(1).max(1000000);
const cents = z.number().int().min(0).max(2000000000);
const date = z.string().datetime();
const rate = z.number().min(0.01).max(100);
const assumptions = z.object({
  target: num,
  qualified: rate,
  booking: rate,
  positive: rate,
  messages: z.number().min(1).max(100),
  days: num,
  daily: num,
  slots: cents,
  maxAcquisition: cents,
  close: rate.or(z.literal(0)),
  effort: cents,
});
const action = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('profile'),
    offer: word,
    owner: id,
    role: word,
    purpose: word,
    agenda: z.string().max(400),
    budget: cents,
    cooldown: num.max(90),
    cap: num.max(10),
    auto: z.boolean(),
  }),
  z.object({
    action: z.literal('calendar'),
    vendor: z.enum(['cal', 'calendly', 'off']),
    secret: z.string().max(300),
  }),
  z.object({
    action: z.literal('market'),
    csv: z.string().max(2000000),
    source: z.enum(['overintel', 'csv']),
    version: word,
    apply: z.boolean(),
  }),
  z.object({ action: z.literal('revoke'), company: id }),
  z.object({ action: z.literal('outcomes'), csv: z.string().max(2000000), apply: z.boolean() }),
  z.object({
    action: z.literal('approve'),
    company: id,
    lead: id,
    proof: word.min(8),
    legal: word.min(8),
    valid: date,
    confirmed: z.literal(true),
  }),
  z.object({
    action: z.literal('watch'),
    company: id,
    site: z.string().max(500),
    keyword: z.string().trim().max(70),
    authorized: z.boolean(),
  }),
  z.object({ action: z.literal('review'), event: id, approve: z.boolean() }),
  z.object({
    action: z.literal('event'),
    key: z.string().uuid(),
    company: id.optional(),
    thread: id.optional(),
    kind: z.enum([
      'expansion',
      'hiring',
      'interest',
      'proposal_request',
      'proposal',
      'won',
      'lost',
      'media',
      'review_cost',
      'data',
      'verification',
      'positive',
      'qualified',
    ]),
    evidence: word,
    at: date,
    cost: cents,
    value: cents,
    confirmed: z.boolean().optional(),
  }),
  z.object({ action: z.literal('useful'), thread: id, key: word, useful: z.boolean() }),
  z.object({ action: z.literal('plan'), campaign: id, values: assumptions }),
  z.object({
    action: z.literal('experiment'),
    campaign: id,
    variant: z.string().trim().min(10).max(5000),
  }),
  z.object({ action: z.literal('stop'), campaign: id }),
  z.object({
    action: z.literal('simulate'),
    riemet: z.boolean().optional(),
    text: z.string().trim().min(5).max(4000),
    objection: z.enum(['price', 'timing', 'trust']),
  }),
]);
function fail(error: string, status = 400) {
  return Response.json({ error }, { status });
}
async function scope(req: Request) {
  const session = await requireSession();
  const params = new URL(req.url).searchParams;
  const client = id.safeParse(params.get('client'));
  if (!client.success) return null;
  const org = session.organizationId;
  const {
    rows: [c],
  } = await query(
    `select c.id,c.name from clients c join organizations o on c.organization_id=o.id
   where c.organization_id=$1 and c.id=$2 and c.status='active' and coalesce(o.overroi_account_status,'active')<>'blocked'`,
    [org, client.data],
  );
  return c
    ? { org, client: client.data, actor: session.userId, admin: session.role !== 'member', params }
    : null;
}

export async function GET(req: Request) {
  try {
    const s = await scope(req);
    if (!s) return fail('Escolha um cliente ativo.', 404);
    const { org, client, params } = s;
    const view = params.get('view');
    if (view === 'study') {
      const campaign = id.parse(params.get('campaign'));
      const study = await campaignStudy(org, client, campaign);
      return study ? Response.json(study) : fail('Campanha indisponível.', 404);
    }
    if (view === 'brief') {
      const thread = id.parse(params.get('thread'));
      const b = await briefing(org, client, thread);
      const {
        rows: [k],
      } = await query(
        'select draft from recovery_cases where organization_id=$1 and client_id=$2 and thread_id=$3 and item_key=$4',
        [org, client, thread, params.get('key')],
      );
      return Response.json({
        brief: b
          ? {
              ...b,
              draft:
                b.auto && params.get('key') === 'm:' + b.messageId && k?.draft && !b.risk
                  ? k.draft
                  : b.draft,
            }
          : null,
      });
    }
    if (view === 'results') return Response.json(await pilotMetrics(org, client));
    if (view === 'radar') return Response.json({ accounts: await radar(org, client) });
    const {
      rows: [profile],
    } = await query(
      `select offer,role_target,owner_id,purpose,agenda,budget,cooldown,weekly_cap,auto_prepare,calendar_vendor
   from commercial_profiles where organization_id=$1 and client_id=$2`,
      [org, client],
    );
    const { rows: users } = await query(
      'select id,name from users where organization_id=$1 and is_active order by name',
      [org],
    );
    return Response.json({ profile, users, admin: s.admin, me: s.actor });
  } catch (e) {
    if (e instanceof z.ZodError) return fail('Identificador inválido.');
    return handleApiError(e);
  }
}

export async function POST(req: Request) {
  try {
    const s = await scope(req);
    if (!s) return fail('Cliente indisponível.', 404);
    const { org, client, actor } = s;
    if (req.headers.get('content-type')?.split(';')[0] !== 'application/json')
      return fail('Envie JSON.', 415);
    const d = action.parse(await req.json());
    if (!s.admin && !['event', 'review', 'useful', 'simulate'].includes(d.action))
      return fail('Apenas administradores podem configurar esta operação.', 403);
    if (d.action === 'simulate') {
      const flags = simulate(d.text);
      const objection = {
        price: 'Isso parece caro para o nosso orçamento. Como vocês calculam o retorno?',
        timing: 'Já temos uma solução e só vamos rever isso em seis meses.',
        trust: 'Que evidência vocês têm de que funcionaria numa empresa como a nossa?',
      }[d.objection];
      if (d.riemet) {
        const origin = process.env.RIEMET_ORIGIN;
        const token = process.env['RIEMET_TOKEN_CLIENT_' + client];
        if (!s.admin || !origin?.startsWith('https://') || !token)
          return fail(
            'Riemet indisponível para este cliente. Desmarque a consulta para simular localmente.',
          );
        if (/@|https?:|(?:\d[\s()-]*){8}/i.test(d.text))
          return fail('Retire links, e-mails e números pessoais da simulação.');
        const response = await fetch(new URL('/api/surveys/preview-interview', origin), {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(25000),
          body: JSON.stringify({
            title: 'Simulação comercial',
            objective: 'Teste uma objeção B2B',
            context_notes: d.text,
            population: {
              mode: 'icp_custom',
              sample_size: 6,
              icp_description: 'Responsável pela compra de serviços B2B no Brasil',
              include_macro_br: false,
            },
            questions: [
              {
                question_id: 'reaction',
                question_type: 'open_ended',
                title: 'Como você reagiria à mensagem comercial? Considere esta objeção. ' + objection,
              },
            ],
            commit_to_ledger: false,
          }),
        });
        if (!response.ok) return fail('A Riemet não concluiu a entrevista. Confira a integração.');
        const result = await response.json();
        const reply = result.respondent?.answers?.reaction;
        if (typeof reply !== 'string') return fail('A entrevista não trouxe resposta.');
        return Response.json({
          flags,
          objection: 'Riemet · ' + (result.is_dry_run ? 'Simulação local · ' : '') + reply,
        });
      }
      return Response.json({ flags, objection });
    }
    return await withTransaction(async (tx) => {
      const {
        rows: [profile],
      } = await tx.query(
        'select * from commercial_profiles where organization_id=$1 and client_id=$2 for update',
        [org, client],
      );
      switch (d.action) {
        case 'profile': {
          if (d.agenda && !/^https:\/\/(?:cal\.com|calendly\.com)\/[\w./%-]+$/.test(d.agenda))
            return fail('Informe um link HTTPS de Cal.com ou Calendly.');
          const result = await tx.query(
            `insert into commercial_profiles(organization_id,client_id,offer,owner_id,role_target,purpose,agenda,budget,cooldown,weekly_cap,auto_prepare)
       select $1,$2,$3,id,$5,$6,$7,$8,$9,$10,$11 from users where organization_id=$1 and id=$4 and is_active
       on conflict(client_id) do update set offer=$3,owner_id=$4,role_target=$5,purpose=$6,agenda=$7,budget=$8,cooldown=$9,weekly_cap=$10,auto_prepare=$11,updated_at=now()`,
            [
              org,
              client,
              d.offer,
              d.owner,
              d.role,
              d.purpose,
              d.agenda,
              d.budget,
              d.cooldown,
              d.cap,
              d.auto,
            ],
          );
          if (!result.rowCount) return fail('Responsável indisponível.');
          if (
            profile &&
            (profile.role_target !== d.role || profile.purpose !== d.purpose || profile.offer !== d.offer)
          )
            await tx.query(
              'update radar_accounts set approved_by=null,valid_until=null where client_id=$1',
              [client],
            );
          await tx.query('update recovery_cases set draft=null,draft_state=null where client_id=$1', [
            client,
          ]);
          break;
        }
        case 'calendar': {
          if (!profile || (d.vendor !== 'off' && d.secret.length < 16))
            return fail('Salve a oferta e use um segredo de ao menos 16 caracteres.');
          await tx.query(
            'update commercial_profiles set calendar_key=$2,calendar_vendor=$3 where client_id=$1',
            [
              client,
              d.vendor === 'off' ? null : encryptJson(d.secret),
              d.vendor === 'off' ? null : d.vendor,
            ],
          );
          break;
        }
        case 'outcomes':
          return Response.json(await importOutcomes(tx, org, client, actor, d.csv, d.apply));
        case 'market': {
          if (d.apply && !profile) return fail('Configure a oferta e a finalidade antes de importar.');
          return Response.json(await importMarket(tx, org, client, d.source, d.version, d.csv, d.apply));
        }
        case 'revoke': {
          const r = await tx.query(
            'update radar_accounts set approved_by=null,valid_until=null where organization_id=$1 and client_id=$2 and company_id=$3 returning company_id',
            [org, client, d.company],
          );
          if (!r.rowCount) return fail('Empresa indisponível.', 404);
          await tx.query(
            "insert into commercial_events(organization_id,client_id,company_id,actor_id,source,external_id,kind,evidence,occurred_at,offer,decision) values($1,$2,$3,$4,'manual',$5,'revoked','Aprovação de contato revogada',now(),$6,'confirmed')",
            [org, client, d.company, actor, crypto.randomUUID(), profile.offer],
          );
          break;
        }
        case 'approve': {
          if (
            !profile ||
            Date.parse(d.valid) <= Date.now() ||
            Date.parse(d.valid) > Date.now() + 365 * 86400000
          )
            return fail('Confira oferta e validade de até um ano.');
          const res = await tx.query(
            `update radar_accounts r set lead_id=l.id,approved_email=l.email,approved_role=l.role_title,proof=$5,legal_basis=$6,valid_until=$7,approved_by=$8,offer=$9
       from leads l where r.organization_id=$1 and r.client_id=$2 and r.company_id=$3 and l.id=$4 and l.company_id=r.company_id
       and l.client_id=$2 and l.organization_id=$1 and nullif(trim(l.role_title),'') is not null and l.status='active'
       and l.validation_status='valid' and l.validation_provider in ('reoon','millionverifier')
       and not exists(select 1 from suppression_list where organization_id=$1 and (client_id=$2 or client_id is null) and lower(email)=lower(l.email))`,
            [org, client, d.company, d.lead, d.proof, d.legal, d.valid, actor, profile.offer],
          );
          if (!res.rowCount)
            return fail('Confira o cargo, a validação externa e os bloqueios deste contato.');
          break;
        }
        case 'watch': {
          if (
            d.site &&
            (!d.authorized ||
              !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/[^?#\s]*)?$/i.test(d.site) ||
              d.keyword.length < 3)
          )
            return fail('Use uma página HTTPS autorizada e um termo de ao menos três letras.');
          const res = await tx.query(
            `update radar_accounts set site=$4,keyword=$5,watch_by=$6,next_check=case when $4::text is null then null else now() end,digest=null,check_error=null,checked_at=null where organization_id=$1 and client_id=$2 and company_id=$3`,
            [org, client, d.company, d.site || null, d.keyword || null, actor],
          );
          if (!res.rowCount) return fail('Empresa indisponível.', 404);
          break;
        }
        case 'review': {
          const r = await tx.query(
            "update commercial_events set decision=$4,reviewer=$5 where organization_id=$1 and client_id=$2 and id=$3 and decision='review'",
            [org, client, d.event, d.approve ? 'confirmed' : 'dismissed', actor],
          );
          if (!r.rowCount) return fail('O sinal já mudou.', 409);
          break;
        }
        case 'event': {
          if (d.kind === 'media' && !d.cost) return fail('Informe o valor gasto em mídia.');
          if (
            Date.parse(d.at) > Date.now() + 60000 ||
            (d.kind === 'won' && !d.value) ||
            (d.kind === 'qualified' && !d.confirmed)
          )
            return fail('Confira a data, a presença e o valor da venda.');
          const {
            rows: [thread],
          } = d.thread
            ? await tx.query(
                `select t.id,t.campaign_id,l.company_id from threads t left join leads l on l.id=t.lead_id and l.client_id=t.client_id where t.organization_id=$1 and t.client_id=$2 and t.id=$3 for update of t`,
                [org, client, d.thread],
              )
            : { rows: [] };
          if (
            (d.thread && !thread) ||
            (!d.thread && !d.company) ||
            (d.company && thread && thread.company_id !== d.company)
          )
            return fail('Conversa ou empresa indisponível.');
          if (
            d.company &&
            !(
              await tx.query(
                'select 1 from radar_accounts where organization_id=$1 and client_id=$2 and company_id=$3',
                [org, client, d.company],
              )
            ).rowCount
          )
            return fail('Empresa indisponível.');
          if (d.cost) {
            const {
              rows: [m],
            } = await tx.query(
              "select coalesce(sum(cost),0) spent from commercial_events where client_id=$1 and recorded_at>=now()-interval '90 days' and external_id<>$2",
              [client, d.key],
            );
            if (!profile || Number(m.spent) + d.cost > profile.budget)
              return fail('O custo excede o teto de 90 dias configurado para este cliente.');
          }
          if (d.kind === 'qualified') {
            if (Date.parse(d.at) > Date.now()) return fail('A reunião ainda não aconteceu.');
            if (await alreadyQualified(tx, org, client, d.at, d.thread, d.company || thread?.company_id))
              return fail('Esta reunião já foi qualificada neste horário.', 409);
          }
          const added = await tx.query(
            `insert into commercial_events(organization_id,client_id,company_id,thread_id,actor_id,source,external_id,kind,evidence,occurred_at,offer,cost,value_cents,campaign_id,decision)
       values($1,$2,$3,$4,$5,'manual',$6,$7,$8,$9,$10,$11,$12,$13,'confirmed') on conflict do nothing`,
            [
              org,
              client,
              d.company || thread?.company_id,
              d.thread,
              actor,
              d.key,
              d.kind,
              d.evidence,
              d.at,
              profile?.offer || '',
              d.cost,
              d.value,
              thread?.campaign_id,
            ],
          );
          if (added.rowCount && d.thread && d.kind === 'qualified')
            await completeMeeting(tx, org, d.thread, d.at);
          break;
        }
        case 'useful': {
          const item = (await todayQueue(org, client, tx, d.thread)).find((i) => i.key === d.key);
          if (!item) return fail('Esta sugestão mudou.', 409);
          await observe(org, [item], tx);
          await tx.query(
            'update recovery_cases set useful=$4,reviewed_at=now(),reviewed_by=$5 where thread_id=$1 and item_key=$2 and client_id=$3',
            [d.thread, d.key, client, d.useful, actor],
          );
          break;
        }
        case 'plan': {
          const res = await tx.query(
            `insert into commercial_plans(organization_id,client_id,campaign_id,assumptions)
      select $1,$2,id,$4 from campaigns where id=$3 and client_id=$2 and organization_id=$1
      on conflict(campaign_id) do update set assumptions=excluded.assumptions`,
            [org, client, d.campaign, d.values],
          );
          if (!res.rowCount) return fail('Campanha indisponível.');
          return Response.json(plan(d.values));
        }
        case 'experiment': {
          const r = await tx.query(
            `update commercial_plans p set variant=$4,control_body=s.body_template,started_at=now()
      from campaign_steps s where s.campaign_id=p.campaign_id and s.step_order=1 and trim(s.body_template)<>$4 and p.organization_id=$1 and p.client_id=$2 and p.campaign_id=$3 and p.started_at is null
      and exists(select 1 from campaigns c where c.id=$3 and c.status in ('draft','paused'))`,
            [org, client, d.campaign, d.variant],
          );
          if (!r.rowCount)
            return fail(
              'Confira se a meta está salva, a campanha está pausada e as versões são diferentes. Cada campanha admite um teste.',
            );
          break;
        }
        case 'stop': {
          await tx.query(
            'update commercial_plans set ended_at=now() where organization_id=$1 and client_id=$2 and campaign_id=$3 and started_at is not null and ended_at is null',
            [org, client, d.campaign],
          );
          break;
        }
      }
      return Response.json({ ok: true });
    });
  } catch (e) {
    if (e instanceof z.ZodError) return fail('Confira os campos obrigatórios, as datas e os limites.');
    if (e instanceof CommercialError) return fail(e.message);
    return handleApiError(e);
  }
}
