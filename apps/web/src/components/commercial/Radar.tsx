'use client';
import { readCsv } from '@/lib/read-csv';
import { useState } from 'react';
import Link from 'next/link';
import { ChevronDown, Settings2, Search } from 'lucide-react';
import { useClientScope } from '../ClientContext';
import {
  ChooseClient,
  Save,
  Outcome,
  form,
  cents,
  field,
  grid,
  money,
  link,
  date,
  request,
  useLoad,
  names,
} from './common';
import NewContact from './NewContact';
import Connections from './Connections';

type Profile = {
  offer: string;
  role_target: string;
  owner_id: string;
  purpose: string;
  agenda: string;
  budget: number;
  cooldown: number;
  weekly_cap: number;
  auto_prepare: boolean;
  calendar_vendor: string;
};
type Config = { admin: boolean; users: { id: string; name: string }[]; me: string; profile?: Profile };
type Account = {
  thread_id: string | null;
  company_id: string;
  name: string;
  cnpj_root: string;
  segment: string;
  region: string;
  market_municipality: string | null;
  size_band: string;
  source: string;
  source_version: string;
  established: string;
  eligible: boolean;
  contacts: { id: string; role: string; email: string; verified: boolean; status: string }[] | null;
  valid_until: string;
  proof: string;
  last_touch: string;
  site: string;
  keyword: string;
  checked_at: string;
  check_error: string;
  cost: string;
  idle_media: string;
  open_proposal: string | null;
  won: string;
  lost: string;
  saleOutcome: 'won' | 'lost' | null;
  outcome: string | null;
  score: { score: number; direct: boolean; points: Record<string, number> };
  events: {
    id: string;
    source: string;
    decision: string;
    kind: string;
    evidence: string;
    occurred_at: string;
  }[];
  similar: {
    wins: number;
    losses: number;
    index: number;
    details: { key: string; w: number; l: number; diff: number }[];
  } | null;
};
type Preview = { total: number; known: number; added: number; skipped: number; linked: number };
function Settings({
  client,
  config,
  reload,
  initial,
}: {
  client: string;
  config: Config;
  reload: () => void;
  initial: string;
}) {
  const p = config.profile;
  const [view, set] = useState(initial ? 'Conexões' : 'Oferta');
  const { clients } = useClientScope();
  const destination = clients.find((c) => c.id === client)?.name || '';
  return (
    <div className="space-y-5 text-sm">
      <div className="flex gap-5 border-b border-line">
        {['Oferta', 'Agenda', 'Conexões'].map((v) => (
          <button
            key={v}
            className={
              'py-2 border-b-2 ' +
              (view === v ? 'font-semibold border-ink' : 'border-transparent text-muted')
            }
            onClick={() => set(v)}
          >
            {v}
          </button>
        ))}
      </div>
      {view === 'Oferta' ? (
        <Save
          label="Salvar configuração"
          submit={async (f) => {
            await request(client, {
              action: 'profile',
              offer: form(f, 'offer'),
              role: form(f, 'role'),
              purpose: form(f, 'purpose'),
              owner: form(f, 'owner'),
              agenda: form(f, 'agenda'),
              budget: cents(f, 'budget'),
              cooldown: Number(f.get('days')),
              cap: Number(f.get('cap')),
              auto: f.has('auto'),
            });
            reload();
          }}
        >
          <label className="block">
            Oferta comercial
            <input required className={field} name="offer" maxLength={240} defaultValue={p?.offer} />
          </label>
          <div className={grid}>
            <label>
              Função de compra
              <input required name="role" className={field} defaultValue={p?.role_target} />
            </label>
            <label>
              Responsável
              <select className={field} name="owner" defaultValue={p?.owner_id || config.me}>
                {config.users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block">
            Finalidade do uso de dados
            <input className={field} name="purpose" required defaultValue={p?.purpose} />
          </label>
          <p className="text-xs text-muted">
            Mudar oferta, função ou finalidade exige confirmar novamente os contatos do Radar.
          </p>
          <details>
            <summary className="cursor-pointer">Limites de contato e custos</summary>
            <div className={grid}>
              <label>
                Intervalo mínimo em dias
                <input
                  required
                  name="days"
                  className={field}
                  type="number"
                  min="1"
                  max="90"
                  defaultValue={p?.cooldown ?? 3}
                />
              </label>
              <label>
                Envios em 7 dias por empresa
                <input
                  required
                  name="cap"
                  className={field}
                  type="number"
                  min="1"
                  max="10"
                  defaultValue={p?.weekly_cap ?? 2}
                />
              </label>
            </div>
            <label className="block">
              Limite de custos manuais em 90 dias (R$)
              <input
                className={field}
                type="number"
                name="budget"
                min={0}
                step=".01"
                defaultValue={(p?.budget || 0) / 100}
              />
            </label>
          </details>
          <label className="block">
            Link de agenda (opcional)
            <input
              type="url"
              name="agenda"
              placeholder="Cal.com ou Calendly"
              className={field}
              defaultValue={p?.agenda}
            />
          </label>
          <label className="flex gap-2 items-start">
            <input className="mt-1" type="checkbox" name="auto" defaultChecked={p?.auto_prepare} />
            SDR · Preparar rascunhos automaticamente para revisão humana
          </label>
        </Save>
      ) : view === 'Agenda' ? (
        <Save
          label="Atualizar integração"
          submit={async (f) => {
            await request(client, {
              action: 'calendar',
              vendor: form(f, 'vendor'),
              secret: form(f, 'secret'),
            });
            reload();
          }}
        >
          <p>
            Cadastre este endereço no provedor de agenda para receber agendamentos e cancelamentos. Use um
            segredo exclusivo por cliente.
          </p>
          <p className="break-all bg-soft px-3 py-2 select-all">
            {window.location.origin}/api/commercial/calendar/{client}
          </p>
          <label className="block">
            Provedor
            <select className={field} name="vendor" defaultValue={p?.calendar_vendor || 'off'}>
              <option value="off">Desativado</option>
              <option value="cal">Cal.com</option>
              <option value="calendly">Calendly</option>
            </select>
          </label>
          <label className="block">
            Segredo de assinatura
            <input name="secret" type="password" autoComplete="new-password" className={field} />
          </label>
        </Save>
      ) : (
        <Connections client={client} initial={initial} destination={destination} />
      )}
    </div>
  );
}
export function Market({
  client,
  finish,
  file: input,
}: {
  client: string;
  finish: () => void;
  file?: File;
}) {
  const [preview, set] = useState<{ counts: Preview; payload: object }>();
  return preview ? (
    <Save
      label="Importar empresas"
      submit={async () => {
        await request(client, { ...preview.payload, apply: true });
        finish();
      }}
    >
      <p>
        {preview.counts.added} novas · {preview.counts.known} conhecidas · {preview.counts.skipped}{' '}
        duplicadas ou inválidas
      </p>
      <p>
        {preview.counts.linked} com contatos na base. O Radar exige confirmação antes da prospecção
        automática dessas empresas.
      </p>
      <button type="button" className={link} onClick={() => set(undefined)}>
        Trocar arquivo
      </button>
    </Save>
  ) : (
    <Save
      label="Conferir arquivo"
      submit={async (f) => {
        const file = input || (f.get('file') as File);
        if (file.size > 2000000) throw Error('O limite é de 2 MB.');
        const payload = {
          action: 'market',
          csv: await readCsv(file),
          version: form(f, 'version'),
          source: form(f, 'source'),
          apply: false,
        };
        set({ counts: await request<Preview>(client, payload), payload });
      }}
    >
      <p>
        Use um recorte comercial autorizado com até 2.000 empresas. A identificação usa a raiz do CNPJ
        validado.
      </p>
      <div className={grid}>
        <label>
          Fonte
          <select defaultValue="csv" name="source" className={field}>
            <option value="overintel">CSV anterior do OverIntel</option>
            <option value="csv">CSV próprio</option>
          </select>
        </label>
        <label>
          Versão ou data da fonte
          <input
            className={field}
            required
            name="version"
            defaultValue={input ? new Date(input.lastModified).toISOString().slice(0, 10) : undefined}
          />
        </label>
      </div>
      {!input && (
        <input
          aria-label="Arquivo de empresas"
          required
          type="file"
          name="file"
          accept=".csv"
          className="w-full"
        />
      )}
      <a
        className={link}
        href={
          'data:text/csv;charset=utf-8,' + encodeURIComponent('cnpj;empresa;setor;uf;porte;abertura\r\n')
        }
        download="empresas.csv"
      >
        Baixar modelo CSV
      </a>
    </Save>
  );
}
function Detail({
  client,
  row: r,
  reload,
  admin,
}: {
  client: string;
  row: Account;
  reload: () => void;
  admin: boolean;
}) {
  const contacts = r.contacts?.filter((l) => l.verified && l.role && l.status === 'active') || [];
  const patch = async (payload: object) => {
    await request(client, { ...payload, company: r.company_id });
    reload();
  };
  return (
    <div className="pt-4 pb-6 grid gap-6 lg:grid-cols-[1.4fr_1fr] text-sm">
      <div className="space-y-4 min-w-0">
        <p className="text-copy">
          Raiz {r.cnpj_root} ·{' '}
          {r.source === 'receita'
            ? 'Receita Federal'
            : r.source === 'overintel'
              ? 'Arquivo histórico do OverIntel'
              : 'CSV'}{' '}
          · {r.source_version}
          {r.established
            ? ' · Abertura em ' + new Date(r.established).toLocaleDateString('pt-BR', { timeZone: 'UTC' })
            : ''}
        </p>
        {r.market_municipality && (
          <div className="flex gap-4">
            <Link
              className={link}
              href={'/companies/market?municipio=' + r.market_municipality + '&vista=mercado'}
            >
              Mercado da cidade
            </Link>
            <Link
              className={link}
              href={'/companies/market?municipio=' + r.market_municipality + '&vista=mapa'}
            >
              Mapa de empresas
            </Link>
          </div>
        )}
        {r.thread_id && (
          <Link className={link} href={'/unibox?threadId=' + r.thread_id}>
            Abrir última conversa
          </Link>
        )}
        <Outcome client={client} company={r.company_id} refresh={reload} />
        {r.events.map((e) => (
          <div key={e.id} className="border-t border-line pt-3 space-y-1 break-words">
            <p className="font-medium">
              {names[e.kind] || e.kind}{' '}
              <span className="font-normal text-xs text-muted">
                · {date(e.occurred_at)} · {e.source} {e.decision === 'dismissed' ? '· Descartado' : ''}
              </span>
            </p>
            <p className="text-copy">{e.evidence}</p>
            {e.decision === 'review' && (
              <Save
                label="Registrar decisão"
                submit={(f) =>
                  patch({ action: 'review', event: e.id, approve: form(f, 'decision') === 'yes' })
                }
              >
                <select aria-label="Decisão" name="decision" className={field}>
                  <option value="no">Descartar alteração</option>
                  <option value="yes">Confirmar mudança comercial</option>
                </select>
              </Save>
            )}
          </div>
        ))}
        <details>
          <summary className="cursor-pointer font-medium">Como a prioridade foi calculada</summary>
          <p className="py-2">
            O índice usa o sinal confirmado mais forte de cada tipo em 90 dias. O peso diminui depois de
            14 e 30 dias. Sem pedido ou interesse direto, o limite é 30. Não representa probabilidade.
          </p>
          {Object.entries(r.score.points).map(([k, v]) => (
            <p key={k}>
              {names[k]} · {v} pontos
            </p>
          ))}
        </details>
        {r.similar && (
          <details>
            <summary className="cursor-pointer font-medium">
              Semelhança com clientes qualificados · {r.similar.index}
            </summary>
            <p className="my-2">
              Atributos anteriores ao contato, comparados entre {r.similar.wins} empresas qualificadas e{' '}
              {r.similar.losses} perdas. Índice exploratório de −100 a 100.
            </p>
            {r.similar.details.map((d) => (
              <p key={d.key}>
                {d.key === 'segment' ? 'Setor' : d.key === 'region' ? 'Região' : 'Porte'} · {d.w}{' '}
                qualificadas e {d.l} perdas com o mesmo atributo
              </p>
            ))}
          </details>
        )}
      </div>
      <div className="min-w-0 space-y-4">
        <p className="font-semibold">Contato comercial</p>
        {r.contacts?.map((c) => (
          <p className="break-words" key={c.id}>
            {c.email}
            <br />
            <span className="text-muted text-xs">
              {c.role || 'Cargo pendente'} · {c.verified ? 'Endereço validado' : 'Verificação pendente'}
            </span>
          </p>
        ))}
        <details>
          <summary className="cursor-pointer font-medium">Adicionar contato</summary>
          <NewContact company={r.company_id} done={reload} />
        </details>
        <Link href="/leads" className={link}>
          Validar contatos
        </Link>
        {r.proof && (
          <p className="text-copy">
            {r.proof}
            {r.valid_until ? ' · Validade até ' + date(r.valid_until) : ''}
          </p>
        )}
        {admin && r.valid_until && (
          <Save label="Revogar aprovação" submit={() => patch({ action: 'revoke' })} />
        )}
        {admin && contacts.length > 0 && (
          <details>
            <summary className="cursor-pointer font-semibold">Confirmar contato</summary>
            <Save
              label="Confirmar elegibilidade"
              submit={(f) =>
                patch({
                  action: 'approve',
                  lead: form(f, 'lead'),
                  proof: form(f, 'proof'),
                  legal: form(f, 'legal'),
                  valid: new Date(form(f, 'valid') + 'T23:59:00-03:00').toISOString(),
                  confirmed: f.has('confirmed'),
                })
              }
            >
              <select required name="lead" className={field} aria-label="Contato">
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.email}
                  </option>
                ))}
              </select>
              <label className="block">
                Evidência da função e do canal
                <input required minLength={8} name="proof" className={field} />
              </label>
              <label className="block">
                Base legal e transparência
                <input required minLength={8} name="legal" className={field} />
              </label>
              <label className="block">
                Válido até
                <input type="date" name="valid" required className={field} />
              </label>
              <label className="block">
                <input type="checkbox" name="confirmed" required /> Confirmei finalidade, função e opção
                de descadastro. Campanhas ativas poderão usar este endereço.
              </label>
            </Save>
          </details>
        )}
        {admin && (
          <details>
            <summary className="cursor-pointer font-semibold">Monitorar página comercial</summary>
            <Save
              label="Atualizar monitoramento"
              submit={(f) =>
                patch({
                  action: 'watch',
                  site: form(f, 'site'),
                  keyword: form(f, 'keyword'),
                  authorized: f.has('authorized'),
                })
              }
            >
              <p className="mt-2 text-copy">
                Após a primeira leitura, mudanças junto ao termo serão enviadas para revisão. Verificação
                a cada seis horas. Limpe a URL para parar.
              </p>
              <label className="block">
                Página oficial HTTPS
                <input type="url" name="site" className={field} defaultValue={r.site} />
              </label>
              <label className="block">
                Termo comercial
                <input name="keyword" className={field} defaultValue={r.keyword} />
              </label>
              <label className="block">
                <input type="checkbox" name="authorized" /> Tenho autorização para acompanhar esta página.
              </label>
            </Save>
          </details>
        )}
        {r.site && (
          <p className="break-words text-xs">
            {r.site} ·{' '}
            {r.check_error && (
              <span className="text-danger">Leitura desatualizada · {r.check_error} · </span>
            )}
            {r.checked_at
              ? 'Última consulta em ' +
                new Date(r.checked_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
              : 'Aguardando leitura'}
          </p>
        )}
      </div>
    </div>
  );
}
function Patterns({ rows, choose }: { rows: Account[]; choose: (v: string) => void }) {
  const won = rows.filter((r) => r.saleOutcome === 'won');
  const lost = rows.filter((r) => r.saleOutcome === 'lost');
  if (!won.length || !lost.length)
    return (
      <p className="text-copy">
        A comparação de vendas exige ganhos e perdas com 90 dias de acompanhamento e atributos anteriores
        ao primeiro contato.
      </p>
    );
  const features = [
    ['segment', 'Setor'],
    ['region', 'Região'],
    ['size_band', 'Porte'],
  ] as const;
  const groups = features
    .flatMap(([key, label]) => {
      const values = new Map<string, { label: string; value: string; wins: number; losses: number }>();
      for (const r of [...won, ...lost]) {
        const value = r[key]?.trim();
        if (!value) continue;
        const k = value.toLowerCase();
        const g = values.get(k) || { label, value, wins: 0, losses: 0 };
        if (r.saleOutcome === 'won') g.wins++;
        else g.losses++;
        values.set(k, g);
      }
      return [...values.values()].map((g) => ({
        ...g,
        difference: (g.wins + 1) / (won.length + 2) - (g.losses + 1) / (lost.length + 2),
      }));
    })
    .filter((g) => g.wins && g.difference > 0)
    .sort((a, b) => b.difference - a.difference)
    .slice(0, 5);
  return (
    <div className="space-y-2">
      <p className="text-copy">
        Características mais frequentes entre {won.length} vendas e {lost.length} perdas em 90 dias. Só
        entram dados conhecidos antes do primeiro contato. Selecione um atributo para pesquisar na base.
      </p>
      {groups.length ? (
        groups.map((g) => (
          <button
            key={g.label + g.value}
            className={link + ' block text-left'}
            onClick={() => choose(g.value)}
          >
            {g.label} · {g.value} · {g.wins} vendas e {g.losses} perdas
          </button>
        ))
      ) : (
        <p>Nenhum atributo em destaque.</p>
      )}
    </div>
  );
}
function RadarClient({ client }: { client: string }) {
  const accounts = useLoad<{ accounts: Account[] }>(client, 'radar');
  const config = useLoad<Config>(client);

  const [filter, select] = useState('all');
  const [query, search] = useState('');
  const [limit, show] = useState(30);
  const [selected, expand] = useState('');
  if (config.status || !config.data) return config.status;
  const { profile, admin } = config.data;
  const rows = accounts.data?.accounts || [];
  const eligible = rows.filter((a) => a.eligible).length;
  const spend = rows.reduce((sum, r) => sum + Number(r.cost), 0);
  const media = (r: Account) => Number(r.idle_media) > 0;
  const visible = rows.filter(
    (r) =>
      (filter === 'all' ||
        (filter === 'ready' && r.eligible) ||
        (filter === 'review' && r.events.some((e) => e.decision === 'review')) ||
        (filter === 'media' && media(r)) ||
        (filter === 'similar' && r.similar) ||
        (filter === 'won' && r.won) ||
        (filter === 'open' && !!r.open_proposal)) &&
      [r.name, r.segment, r.region, r.size_band, r.cnpj_root]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  if (filter === 'media') visible.sort((a, b) => Number(b.idle_media) - Number(a.idle_media));
  if (filter === 'open')
    visible.sort((a, b) => String(a.open_proposal).localeCompare(String(b.open_proposal)));
  if (filter === 'similar') visible.sort((a, b) => (b.similar?.index || 0) - (a.similar?.index || 0));
  return (
    <div className="py-6 space-y-6 text-sm">
      <div className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h2 className="section-title">{profile?.offer || 'Radar de oportunidades'}</h2>
          <p className="mt-1 text-copy">
            {profile
              ? profile.role_target + ' · ' + rows.length + ' empresas · ' + eligible + ' elegíveis'
              : 'Defina a oferta, quem decide e os limites de contato para começar.'}
          </p>
        </div>
        {admin && (
          <div className="flex flex-wrap gap-2">
            <Link className="btn secondary" href="/preferences">
              <Settings2 />
              {profile ? 'Configurar' : 'Definir oferta'}
            </Link>
            {profile && (
              <Link className="btn" href="/companies/market?vista=lista" prefetch={false}>
                <Search />
                Buscar empresas
              </Link>
            )}
          </div>
        )}
      </div>
      {spend > 0 && (
        <p>
          {money(spend)} de gastos registrados em 90 dias ·{' '}
          {eligible
            ? money(spend / eligible) + ' por empresa elegível'
            : 'Nenhum contato elegível. Revise a fonte antes de ampliar.'}
        </p>
      )}
      {rows.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">Da empresa ao contato elegível</summary>
          <div className="mt-3 text-copy space-y-1">
            <p>
              {rows.length} empresas · {rows.filter((r) => r.contacts?.length).length} com contato ·{' '}
              {
                rows.filter((r) => r.contacts?.some((c) => c.role && c.verified && c.status === 'active'))
                  .length
              }{' '}
              com cargo e endereço validado · {eligible} elegíveis
            </p>
            {['receita', 'overintel', 'csv'].map((source) => {
              const group = rows.filter((r) => r.source === source);
              if (!group.length) return null;
              const cost = group.reduce((total, r) => total + Number(r.cost), 0);
              const count = group.filter((r) => r.eligible).length;
              return (
                <p key={source}>
                  {source === 'receita'
                    ? 'Receita Federal'
                    : source === 'csv'
                      ? 'CSV próprio'
                      : 'Arquivo histórico do OverIntel'}{' '}
                  · {count} de {group.length} elegíveis ·{' '}
                  {count
                    ? money(cost / count) + ' por empresa elegível'
                    : money(cost) + ' sem contato elegível'}
                </p>
              );
            })}
            <p className="text-xs">
              Custos externos registrados em reais nos últimos 90 dias. O consumo de IA em dólares fica em
              Resultados.
            </p>
          </div>
        </details>
      )}
      {rows.length > 0 && (
        <div className="flex flex-wrap gap-3">
          <input
            type="search"
            aria-label="Pesquisar empresas"
            placeholder="Nome, setor, UF ou raiz do CNPJ"
            value={query}
            onChange={(e) => search(e.target.value)}
            className="px-3 border border-rule grow"
          />
          <select
            aria-label="Exibir oportunidades"
            className="px-3 border border-rule"
            value={filter}
            onChange={(e) => select(e.target.value)}
          >
            <option value="all">Todas as empresas</option>
            <option value="ready">Contato elegível</option>
            <option value="review">Sinais para conferir</option>
            <option value="open">Propostas em aberto</option>
            <option value="media">Mídia sem avanço registrado</option>
            <option value="won">Clientes conquistados</option>
            <option value="similar">Empresas semelhantes</option>
          </select>
        </div>
      )}
      {filter === 'won' && (
        <Patterns
          rows={rows}
          choose={(v) => {
            select('all');
            search(v);
            expand('');
          }}
        />
      )}
      {filter === 'media' && (
        <p className="text-copy">
          {money(visible.reduce((sum, r) => sum + Number(r.idle_media), 0))} em mídia de 14 a 90 dias sem
          interesse ou avanço registrado desde o gasto. Confira a atribuição antes de alterar o
          investimento.
        </p>
      )}
      {accounts.status ||
        (!visible.length ? (
          <p className="border-t border-line py-8 text-copy">
            {!rows.length
              ? 'As empresas importadas aparecerão aqui, ordenadas pelas evidências mais recentes.'
              : filter === 'similar'
                ? 'A comparação exige qualificações e perdas com 30 dias completos e atributos registrados antes do contato.'
                : 'Nenhuma empresa neste recorte.'}
          </p>
        ) : (
          <div className="border-t border-rule">
            {visible.slice(0, limit).map((r) => (
              <article className="border-b border-line" key={r.company_id}>
                <button
                  aria-expanded={selected === r.company_id}
                  onClick={() => expand(selected === r.company_id ? '' : r.company_id)}
                  className="w-full text-left grid grid-cols-[1fr_auto] items-center gap-3 py-4 md:grid-cols-[2fr_1.5fr_1fr_1fr_auto] hover:bg-soft"
                >
                  <span className="min-w-0 break-words">
                    <strong>{r.name}</strong>
                    <span className="block text-xs mt-1 text-muted">
                      {[r.region, r.segment, r.size_band].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="text-copy">
                    {filter === 'all' &&
                    r.events[0]?.decision !== 'dismissed' &&
                    r.events[0]?.evidence ? (
                      <>
                        {r.events[0].evidence.slice(0, 90)}
                        <small className="block text-muted">{date(r.events[0].occurred_at)}</small>
                      </>
                    ) : filter === 'media' ? (
                      money(r.idle_media)
                    ) : filter === 'open' && r.open_proposal ? (
                      'Proposta de ' + date(r.open_proposal)
                    ) : r.events.find((e) => e.decision === 'review') ? (
                      'Conferir mudança'
                    ) : r.won ? (
                      'Venda registrada'
                    ) : r.score.direct ? (
                      'Interesse registrado'
                    ) : (
                      'Em observação'
                    )}
                  </span>
                  <span>{r.eligible ? 'Contato elegível' : 'Contato pendente'}</span>
                  <span className="text-xs text-muted">
                    {filter === 'similar' ? 'Semelhança' : 'Intenção'}{' '}
                    <strong className="tabular-nums text-ink">
                      {filter === 'similar' ? r.similar?.index : r.score.score}
                    </strong>
                  </span>
                  <ChevronDown className="hidden md:block" size={16} />
                </button>
                {selected === r.company_id && (
                  <Detail row={r} client={client} reload={accounts.reload} admin={admin} />
                )}
              </article>
            ))}
            {limit < visible.length && (
              <button className="btn secondary mt-5" onClick={() => show(limit + 30)}>
                Mostrar mais
              </button>
            )}
          </div>
        ))}
    </div>
  );
}
export default function Radar({ client }: { client: string }) {
  return client ? <RadarClient client={client} /> : <ChooseClient />;
}

export function Preferences({ client, initial }: { client: string; initial: string }) {
  const config = useLoad<Config>(client);
  if (config.status || !config.data) return config.status;
  if (!config.data.admin) return <p>Somente administradores podem editar as preferências.</p>;
  return <Settings client={client} initial={initial} config={config.data} reload={config.reload} />;
}
