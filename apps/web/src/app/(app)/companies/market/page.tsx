'use client';
import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { CompanyNav } from '@/components/SectionNav';
import { Modal } from '@/components/ui';
import { monthsAgo } from '@/lib/catalog-period';
import Selection from './Selection';
import { City, Company, Stats, Results, cnpj, date, number, response, useQuery } from './catalog';

const MapView = dynamic(() => import('./Map'), { ssr: false, loading: () => <p>Abrindo mapa…</p> });
const field = 'border border-rule py-2 px-3 text-sm';
type Status = { admin: boolean; status: string; data_ref: string; tiles: string };
const params = () => new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
function CityPicker({ select }: { select: (city: City) => void }) {
  const [text, type] = useState('');
  const q = text.trim();
  const { data, error } = useQuery<City[]>(q.length > 1 ? 'cities?q=' + encodeURIComponent(q) : '', 250);
  return (
    <div className="max-w-lg my-10">
      <label className="section-title block mb-3" htmlFor="city">
        Em qual cidade você quer prospectar?
      </label>
      <input
        id="city"
        type="search"
        className={field + ' w-full'}
        maxLength={80}
        value={text}
        placeholder="Cidade ou código IBGE"
        onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && data?.length === 1) select(data[0]);
        }}
      />
      <div aria-live="polite">
        {error ||
          data?.map((c) => (
            <button
              key={c.id}
              className="flex w-full justify-between py-3 border-b border-line text-left hover:text-accent"
              onClick={() => select(c)}
            >
              {c.nome} · {c.uf}
              <span className="text-muted">{c.id}</span>
            </button>
          ))}
        {data?.length === 0 && (
          <p className="mt-3">Cidade não encontrada. Confira o nome ou o código IBGE.</p>
        )}
      </div>
    </div>
  );
}

export default function Market() {
  const status = useQuery<Status>('status');
  const [id, choose] = useState(() => params().get('municipio') || '');
  const city = useQuery<City[]>(id ? 'cities?q=' + encodeURIComponent(id) : '');
  const current = city.data?.find((c) => c.id === id);
  function change(code: string) {
    window.history.replaceState(null, '', location.pathname + (code ? '?municipio=' + code : ''));
    choose(code);
  }
  return (
    <div>
      <h1 className="page-title mb-5">Empresas</h1>
      <CompanyNav />
      {status.error ? (
        <p role="alert">{status.error}</p>
      ) : !status.data ? (
        <p>Consultando cadastro…</p>
      ) : status.data.status !== 'ok' ? (
        <p>
          Cadastro ainda indisponível.{' '}
          {status.data.admin
            ? 'Configure o pacote de dados da Receita Federal no serviço de empresas.'
            : 'Fale com o administrador.'}
        </p>
      ) : !id ? (
        <CityPicker select={(c) => change(c.id)} />
      ) : current ? (
        <Explorer key={id} city={current} status={status.data} reset={() => change('')} />
      ) : city.error || city.data ? (
        <p>
          {city.error || 'Cidade não encontrada.'}{' '}
          <button className="text-accent" onClick={() => change('')}>
            Buscar cidade
          </button>
        </p>
      ) : (
        <p>Localizando cidade…</p>
      )}
    </div>
  );
}

const percent = (part: number, total: number) =>
  (total ? part / total : 0).toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
const sectors = ['secao', 'divisao', 'cnae'];
const names = ['Setor', 'Divisão', 'CNAE'];
const extra = ['porte', 'mei', 'meses'];
const areas = ['h3_r7', 'h3_r8'];
function Explorer({ city, status, reset }: { city: City; status: Status; reset: () => void }) {
  const [filters, update] = useState(params);
  const get = (key: string) => filters.get(key) || '';
  const page = Math.max(1, parseInt(get('pagina'), 10) || 1);
  const order = get('ordem') === 'recentes' ? 'recentes' : 'nome';
  const area = areas.some(get);
  const [text, type] = useState(get('q'));
  const [more, expand] = useState(extra.some(get));
  const [map, toggleMap] = useState(area);
  const [detail, open] = useState<Company>();
  const [ids, select] = useState<string[]>([]);
  const [csv, downloading] = useState(false);
  const [error, fail] = useState('');
  const [labels, label] = useState<Record<string, string>>({});
  function change(values: Record<string, string>, clear = false) {
    const next = clear ? new URLSearchParams({ municipio: city.id }) : new URLSearchParams(filters);
    next.delete('pagina');
    for (const [k, v] of Object.entries(values)) v ? next.set(k, v) : next.delete(k);
    if (clear || Object.keys(values).some((key) => key !== 'pagina' && key !== 'ordem')) select([]);
    window.history.replaceState(null, '', location.pathname + '?' + next);
    update(next);
    fail('');
  }
  useEffect(() => {
    const value = text.trim();
    if (value === filters.get('q') || (!value && !filters.has('q')) || value.length === 1) return;
    const timer = setTimeout(() => change({ q: value }), 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, filters]);
  const query = new URLSearchParams({ municipio: city.id, incluir_sede: String(!area) });
  for (const k of [...sectors, ...areas, 'porte', 'q']) if (get(k)) query.set(k, get(k));
  if (get('mei')) query.set('mei', String(get('mei') === 'sim'));
  const months = Number(get('meses'));
  if (months >= 1 && months <= 120) query.set('abertura_de', monthsAgo(status.data_ref, months));
  const stats = useQuery<Stats>('summary?' + query);
  const ordered = query + '&ordem=' + order;
  const list = useQuery<Results>(map ? '' : 'list?' + ordered + '&pagina=' + page);
  const items = list.data?.itens || [];
  const all = items.length > 0 && items.every((r) => ids.includes(r.cnpj));
  function toggle(rows: Company[], on: boolean) {
    const keys = rows.map((r) => r.cnpj);
    select(
      on ? Array.from(new Set([...ids, ...keys])).slice(0, 100) : ids.filter((id) => !keys.includes(id)),
    );
  }
  async function download() {
    downloading(true);
    fail('');
    try {
      const blob = await (await response('csv?' + ordered)).blob();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'empresas-' + city.id + '.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      downloading(false);
    }
  }
  const group = stats.data?.grupos[0]?.nivel;
  function filterGroup(code: string) {
    const item = stats.data?.grupos.find((g) => g.codigo === code);
    if (item) {
      change({ [item.nivel]: item.codigo });
      label({ ...labels, [item.nivel]: item.descricao });
    }
  }
  const pages = Math.ceil((list.data?.total || 0) / 50);
  const message = error || stats.error || list.error;
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 mt-6 mb-2">
        <h2 className="section-title">
          {city.nome} · {city.uf}
        </h2>
        <button className="text-accent text-sm" onClick={reset}>
          Trocar cidade
        </button>
        <span className="text-sm text-muted sm:ml-auto">Receita Federal · {date(status.data_ref)}</span>
      </div>
      <p className="text-muted text-sm mb-5 min-h-5" aria-live="polite">
        {stats.data ? (
          <>
            <strong className="text-ink">
              {number(stats.data.total)} {stats.data.total === 1 ? 'empresa ativa' : 'empresas ativas'}
            </strong>{' '}
            ·{' '}
            <span className="whitespace-nowrap">
              {number(stats.data.abertas_12m)} {stats.data.abertas_12m === 1 ? 'nova' : 'novas'} em 12
              meses
            </span>{' '}
            · {number(stats.data.mei)} MEI
          </>
        ) : stats.error ? (
          ''
        ) : (
          'Consultando…'
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          className={field + ' flex-auto w-52'}
          aria-label="Nome da empresa"
          placeholder="Nome da empresa"
          type="search"
          value={text}
          maxLength={60}
          onChange={(e) => type(e.target.value)}
        />
        {!get('cnae') && (
          <select
            className={field + ' w-full sm:w-64'}
            aria-label="Atividade econômica"
            disabled={!group}
            value=""
            onChange={(e) => filterGroup(e.target.value)}
          >
            <option value="">
              {get('divisao') ? 'Escolher CNAE' : get('secao') ? 'Escolher divisão' : 'Todos os setores'}
            </option>
            {stats.data?.grupos.map((g) => (
              <option value={g.codigo} key={g.codigo}>
                {g.descricao} · {number(g.total)}
              </option>
            ))}
          </select>
        )}
        <button className="btn secondary" aria-expanded={more} onClick={() => expand(!more)}>
          Filtros{extra.some(get) ? ' (' + extra.filter(get).length + ')' : ''}
        </button>
        <button className="btn secondary" onClick={() => toggleMap(!map)}>
          {map ? 'Ver lista' : 'Ver mapa'}
        </button>
      </div>
      {text.trim().length === 1 && <p className="mt-2 text-sm">Digite pelo menos dois caracteres.</p>}
      {more && (
        <div className="flex gap-2 flex-wrap mt-2">
          <select
            aria-label="Porte"
            className={field}
            value={get('porte')}
            onChange={(e) => change({ porte: e.target.value })}
          >
            <option value="">Todos os portes</option>
            {['MEI', 'Microempresa ou não informado', 'Empresa de pequeno porte', 'Demais'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select
            aria-label="MEI"
            className={field}
            value={get('mei')}
            onChange={(e) => change({ mei: e.target.value })}
          >
            <option value="">Com e sem MEI</option>
            <option value="sim">Só MEI</option>
            <option value="nao">Sem MEI</option>
          </select>
          <select
            aria-label="Abertura"
            className={field}
            value={get('meses')}
            onChange={(e) => change({ meses: e.target.value, ordem: e.target.value ? 'recentes' : '' })}
          >
            <option value="">Qualquer data de abertura</option>
            {[1, 3, 6, 12, 24, 36].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? 'Último mês' : 'Últimos ' + n + ' meses'}
              </option>
            ))}
          </select>
          {group && stats.data && (
            <details className="w-full text-sm mt-1" key={group}>
              <summary className="text-accent py-1">
                Comparar {group === 'secao' ? 'setores' : group === 'divisao' ? 'divisões' : 'atividades'}
              </summary>
              <div className="mt-2 max-h-72 overflow-auto divide-y divide-line">
                <div className="grid grid-cols-[2fr_1fr_1fr_1fr] py-2 text-muted text-right gap-2">
                  <span className="text-left">Atividade</span>
                  <span>Ativas</span>
                  <span>Novas em 12 meses</span>
                  <span>MEI</span>
                </div>
                {stats.data.grupos.map((g) => (
                  <button
                    key={g.codigo}
                    className="grid grid-cols-[2fr_1fr_1fr_1fr] gap-2 py-2 items-center w-full text-right hover:bg-canvas"
                    onClick={() => filterGroup(g.codigo)}
                  >
                    <span className="text-left break-words text-accent">{g.descricao}</span>
                    <span>{number(g.total)}</span>
                    <span>
                      {number(g.abertas_12m)}
                      <small className="block text-muted">{percent(g.abertas_12m, g.total)}</small>
                    </span>
                    <span>
                      {number(g.mei)}
                      <small className="block text-muted">{percent(g.mei, g.total)}</small>
                    </span>
                  </button>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 text-sm my-4">
        {sectors.map(
          (k, index) =>
            get(k) && (
              <button
                className="text-accent max-w-full truncate"
                key={k}
                onClick={() => change(Object.fromEntries(sectors.slice(index).map((key) => [key, ''])))}
              >
                {labels[k] || names[index] + ' ' + get(k)} ×
              </button>
            ),
        )}
        {area && (
          <button className="text-accent" onClick={() => change({ h3_r7: '', h3_r8: '' })}>
            Área do mapa ×
          </button>
        )}
        {[...sectors, ...extra, ...areas, 'q'].some(get) && (
          <button
            onClick={() => {
              change({}, true);
              type('');
              label({});
            }}
          >
            Limpar filtros
          </button>
        )}
        {!map && (
          <select
            className="border-0 text-muted"
            aria-label="Ordenar"
            value={order}
            onChange={(e) => change({ ordem: e.target.value })}
          >
            <option value="nome">Nome de A a Z</option>
            <option value="recentes">Abertura mais recente</option>
          </select>
        )}
        <button className="ml-auto text-accent" disabled={csv || !stats.data?.total} onClick={download}>
          {csv
            ? 'Preparando…'
            : (stats.data?.total || 0) > 50000
              ? 'Exportar 50 mil em CSV'
              : 'Exportar CSV'}
        </button>
      </div>
      {message && (
        <p role="alert" className="py-3 text-danger">
          {message}
        </p>
      )}
      {status.admin && <Selection municipio={city.id} ids={ids} clear={() => select([])} />}
      {map ? (
        <MapView
          city={city}
          tiles={status.tiles}
          filters={query.toString()}
          open={open}
          area={(cell, level) => change({ h3_r7: '', h3_r8: '', ['h3_r' + level]: cell })}
        />
      ) : !list.data ? (
        !list.error && <p>Buscando empresas…</p>
      ) : (
        <>
          {items.length ? (
            <div className="divide-y divide-line border-y border-line">
              <div className="flex items-center py-3 gap-3 text-sm text-muted">
                {status.admin && (
                  <input
                    aria-label="Selecionar página"
                    type="checkbox"
                    checked={all}
                    disabled={!all && ids.length === 100}
                    onChange={() => toggle(items, !all)}
                  />
                )}
                <div className="grid flex-1 md:grid-cols-[2fr_2fr_1fr] gap-4">
                  <span>Empresa</span>
                  <span className="hidden md:block">Atividade</span>
                  <span className="hidden md:block">Abertura</span>
                </div>
              </div>
              {items.map((r) => (
                <div key={r.cnpj} className="flex items-center gap-3 hover:bg-canvas">
                  {status.admin && (
                    <input
                      type="checkbox"
                      aria-label={'Selecionar ' + r.nome_exibicao}
                      checked={ids.includes(r.cnpj)}
                      disabled={!ids.includes(r.cnpj) && ids.length === 100}
                      onChange={(e) => toggle([r], e.target.checked)}
                    />
                  )}
                  <button
                    onClick={() => open(r)}
                    className="text-left flex-1 grid min-w-0 py-3 md:grid-cols-[2fr_2fr_1fr] md:gap-4 text-sm items-center"
                  >
                    <span className="min-w-0 break-words font-medium">
                      {r.nome_exibicao}
                      <span className="block font-normal text-muted">
                        {cnpj(r.cnpj)}
                        {r.bairro ? ' · ' + r.bairro : ''}
                      </span>
                    </span>
                    <span className="text-copy">{r.desc_cnae_principal}</span>
                    <span className="hidden md:block tabular-nums">{date(r.data_inicio_atividade)}</span>
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-6">Nenhuma empresa nesta {page > 1 ? 'página' : 'busca'}.</p>
          )}
          {(pages > 1 || page > 1) && (
            <div className="flex justify-between items-center my-4 text-sm">
              <button
                className="btn secondary"
                disabled={page <= 1}
                onClick={() => change({ pagina: String(Math.min(page - 1, pages || 1)) })}
              >
                Anterior
              </button>
              <span>
                {number(page)} de {number(pages || 1)}
              </span>
              <button
                className="btn secondary"
                disabled={page >= pages}
                onClick={() => change({ pagina: String(page + 1) })}
              >
                Próxima
              </button>
            </div>
          )}
        </>
      )}
      {detail && (
        <Modal
          open
          title={detail.nome_exibicao}
          subtitle={cnpj(detail.cnpj)}
          onClose={() => open(undefined)}
        >
          <dl className="space-y-3 text-sm">
            {[
              ['Razão social', detail.razao_social],
              [
                'Atividade',
                [detail.cod_cnae_principal, detail.desc_cnae_principal].filter(Boolean).join(' · '),
              ],
              ['Porte', detail.porte],
              ['Abertura', date(detail.data_inicio_atividade)],
              [
                'Endereço',
                [detail.logradouro, detail.numero, detail.bairro, detail.cep].filter(Boolean).join(', '),
              ],
              [
                'Localização',
                detail.metodo_geo === 'sede_municipio'
                  ? 'Somente município'
                  : detail.metodo_geo === 'cep8_centroide'
                    ? 'Aproximada pelo CEP'
                    : detail.erro_estimado_m
                      ? 'Margem estimada de ' + detail.erro_estimado_m + ' m'
                      : '',
              ],
            ].map(
              ([k, v]) =>
                v && (
                  <div key={k}>
                    <dt className="text-muted">{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ),
            )}
          </dl>
          {status.admin && (
            <button
              className="btn mt-6"
              disabled={ids.length === 100 && !ids.includes(detail.cnpj)}
              onClick={() => {
                toggle([detail], !ids.includes(detail.cnpj));
                open(undefined);
              }}
            >
              {ids.includes(detail.cnpj) ? 'Remover da seleção' : 'Selecionar empresa'}
            </button>
          )}
        </Modal>
      )}
    </>
  );
}
