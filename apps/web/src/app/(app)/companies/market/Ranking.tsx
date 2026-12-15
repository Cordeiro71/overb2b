import { useState } from 'react';
import { useQuery, number, api } from './catalog';
import { field, Normalizar, valorNormalizado, preset, LinhaRanking, State, Navigate } from './territory';
import { Indicators, Scale, useMetrics, Bar } from './Indicators';

export default function Ranking({
  navigate,
  uf = '',
  initial = '',
}: {
  navigate: Navigate;
  uf?: string;
  initial?: string;
}) {
  const [expanded, toggle] = useState(false);
  const [level, setLevel] = useState('municipio');
  const [state, setState] = useState(uf);
  const [key, setKey] = useState<string>(initial || preset[0][0]);
  const [min, from] = useState(initial ? '' : '100000');
  const [max, to] = useState('');
  const [order, sort] = useState('desc');
  const [mode, scale] = useState<Normalizar>('total');
  const [limit, show] = useState(20);
  const cities = level === 'municipio';
  const { metric, items, error } = useMetrics(level, key);
  const measure = metric?.normalizacoes.includes(mode) ? mode : 'total';
  const states = useQuery<State[]>('territory/meta/ufs');
  const params = new URLSearchParams({
    nivel: level,
    indicador: metric?.indicador || '',
    normalizar: measure,
    ordem: order,
  });
  if (cities && state) params.set('uf', state);
  if (cities && min) params.set('pop_min', min);
  if (cities && max) params.set('pop_max', max);
  const invalid = !!(cities && max && Number(max) < Number(min));
  const rows = useQuery<LinhaRanking[]>(
    !invalid && metric ? 'territory/ranking?' + params + '&limite=500' : '',
    180,
  );
  const peak = Math.max(...(rows.data || []).map((r) => Math.abs(r.valor || 0)), 0);
  const active = (id: string) =>
    cities && id === key && mode === (id === 'estab_ativos' ? 'per_capita' : 'total');
  function applyPreset(id: string) {
    const choice = preset.find(([k]) => k === id);
    if (!choice) return;
    setKey(id);
    setLevel('municipio');
    scale(id === 'estab_ativos' ? 'per_capita' : 'total');
    from(choice[2] ? String(choice[2]) : '');
    to('');
    sort('desc');
    show(20);
  }
  return (
    <section className="space-y-4 text-sm">
      <select
        className={field + ' w-full sm:hidden'}
        aria-label="Atalhos do ranking"
        value={preset.find(([k]) => active(k))?.[0] || ''}
        onChange={(e) => applyPreset(e.target.value)}
      >
        <option value="" disabled>
          Outros rankings
        </option>
        {preset.map(([id, label]) => (
          <option value={id} key={id}>
            {label}
          </option>
        ))}
      </select>
      <div className="hidden sm:flex gap-x-4 gap-y-2 flex-wrap">
        {preset.map(([id, label]) => (
          <button
            key={id}
            aria-pressed={active(id)}
            className="text-muted aria-pressed:text-accent aria-pressed:font-semibold hover:text-ink"
            onClick={() => applyPreset(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Territórios"
          className={field}
          value={level}
          onChange={(e) => {
            setLevel(e.target.value);
            scale('total');
            show(20);
          }}
        >
          <option value="municipio">Cidades</option>
          <option value="uf">Estados</option>
        </select>
        {cities && (
          <select
            className={field}
            aria-label="Estado do ranking"
            value={state}
            onChange={(e) => setState(e.target.value)}
          >
            <option value="">Brasil</option>
            {states.data?.map((u) => (
              <option key={u.sigla_uf} value={u.sigla_uf}>
                {u.nome}
              </option>
            ))}
          </select>
        )}
        <Indicators
          value={metric?.indicador || ''}
          items={items}
          choose={(v) => {
            setKey(v);
            scale('total');
            show(20);
          }}
        />
        <Scale metric={metric} value={measure} set={scale} />
        <button className="btn secondary" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
          Filtros
          {cities && (min || max)
            ? ' · ' + (min ? number(+min) : '0') + (max ? ' a ' + number(+max) : '+') + ' hab.'
            : ''}
        </button>
      </div>
      {expanded && (
        <div className="flex items-center flex-wrap gap-2">
          {cities && (
            <>
              <span className="text-muted">Habitantes</span>
              <input
                className={field + ' w-28'}
                type="number"
                min="0"
                aria-label="Mínimo de habitantes"
                value={min}
                placeholder="De"
                onChange={(e) => from(e.target.value)}
              />
              <input
                className={field + ' w-28'}
                type="number"
                min="0"
                aria-label="Máximo de habitantes"
                value={max}
                placeholder="Até"
                onChange={(e) => to(e.target.value)}
              />
            </>
          )}
          <select
            className={field}
            value={order}
            aria-label="Ordenar ranking"
            onChange={(e) => sort(e.target.value)}
          >
            <option value="desc">Maiores primeiro</option>
            <option value="asc">Menores primeiro</option>
          </select>
        </div>
      )}
      <div className="flex gap-2 items-center flex-wrap">
        {metric && (
          <p className="text-muted text-xs">
            {[metric.fonte, metric.periodo, metric.selo].filter(Boolean).join(' · ')}
          </p>
        )}
        {rows.data?.length ? (
          <a
            className="text-accent ml-auto"
            href={api + 'territory/ranking?' + params + '&formato=csv&limite=20000'}
            download
          >
            Baixar ranking
          </a>
        ) : null}
      </div>
      {invalid
        ? 'Confira o intervalo de população.'
        : error ||
          rows.error ||
          (!rows.data
            ? 'Ordenando territórios…'
            : !rows.data.length
              ? 'Nenhum resultado para estes filtros.'
              : null)}
      <div className="divide-y divide-line">
        {rows.data?.slice(0, limit).map((r) => {
          const value = valorNormalizado(r.valor, metric?.unidade || null, measure);
          return (
            <div
              className="group grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)] sm:grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,1fr)_8rem] gap-x-2 items-center py-3"
              key={r.id}
            >
              <span className="text-muted tabular-nums">{r.posicao}</span>
              <button
                className="text-left font-medium hover:text-accent"
                onClick={() => navigate(cities ? r.id : '', 'mercado', cities ? '' : r.id)}
              >
                {r.nome}
                {cities ? ' · ' + r.sigla_uf : ''}
              </button>
              <div className="text-right">
                <span className="tabular-nums">{value.num}</span>{' '}
                <span className="text-xs text-muted">{value.sufixo}</span>
                <Bar value={r.valor || 0} max={peak} />
              </div>
              <button
                className="col-start-2 sm:col-start-4 text-left sm:text-right text-muted hover:text-accent group-focus-within:text-accent group-hover:text-accent"
                onClick={() =>
                  navigate(cities ? r.id : '', cities ? 'lista' : 'mapa', cities ? '' : r.id)
                }
              >
                {cities ? 'Ver empresas' : 'Ver cidades'}
              </button>
            </div>
          );
        })}
      </div>
      {(rows.data?.length || 0) > limit && (
        <button className="btn secondary" onClick={() => show(limit + 40)}>
          Mostrar mais
        </button>
      )}
    </section>
  );
}
