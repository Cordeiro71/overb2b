import { useState } from 'react';
import { useQuery } from './catalog';
import {
  Achado,
  Campo,
  Lugar,
  Navigate,
  field,
  norm,
  ordenarTemas,
  temValor,
  valorLinha,
} from './territory';
import { CampoCard, CampoTabela, TemaSecao, Evolucao } from './Profile';
import Ranking from './Ranking';
import { Bar } from './Indicators';

export function PlacePicker({
  pick,
  label = 'Cidade, estado ou código IBGE',
  exclude = [],
}: {
  pick: (place: Achado) => void;
  label?: string;
  exclude?: string[];
}) {
  const [q, input] = useState('');
  const result = useQuery<Achado[]>(
    q.trim().length >= 2 ? 'territory/busca?q=' + encodeURIComponent(q.trim()) : '',
    220,
  );
  const list = result.data?.filter((item) => !exclude.includes(item.id));
  function apply(place: Achado) {
    input('');
    pick(place);
  }
  return (
    <div
      className="relative min-w-0 flex-auto max-w-lg"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) input('');
      }}
    >
      <input
        className={field + ' w-full'}
        type="search"
        aria-label={label}
        placeholder={label}
        maxLength={80}
        value={q}
        onChange={(e) => input(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && list?.length) apply(list[0]);
          if (e.key === 'Escape') input('');
        }}
      />
      {q.trim().length >= 2 && (
        <div
          className="absolute top-full w-full border border-rule bg-white z-40 overflow-y-auto max-h-72 text-sm"
          aria-live="polite"
        >
          {list?.map((item) => (
            <button
              key={item.id}
              className="flex justify-between text-left items-center gap-2 p-3 hover:bg-soft border-b border-line w-full"
              onClick={() => apply(item)}
            >
              {item.nome}{' '}
              <span className="text-muted">{item.nivel === 'uf' ? 'Estado' : item.sigla_uf}</span>
            </button>
          ))}
          {!list?.length && (
            <div className="p-3 text-muted">
              {result.error || (list ? 'Nenhum lugar encontrado.' : 'Buscando…')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function usePlace(id: string) {
  return useQuery<Lugar>(id ? 'territory/lugar/' + (id.length === 2 ? 'uf/' : 'municipio/') + id : '');
}
function Compare({
  base,
  other,
  update,
  navigate,
}: {
  base: Lugar;
  other: string[];
  update: (ids: string[]) => void;
  navigate: Navigate;
}) {
  const a = usePlace(other[0]),
    b = usePlace(other[1]),
    c = usePlace(other[2]);
  const places = [base, ...[a, b, c].flatMap((r) => (r.data ? [r.data] : []))];
  const [term, search] = useState('');
  const [topic, filter] = useState('resumo');
  const themes = Array.from(new Set(places.flatMap((p) => p.temas.map((t) => t.tema))));
  const metrics = places.map(
    (p) =>
      new Map(
        topic === 'resumo'
          ? p.resumo.filter(temValor).map((m) => [m.indicador, m] as const)
          : p.temas
              .filter((t) => !topic || t.tema === topic)
              .flatMap((t) => t.indicadores.filter(temValor).map((m) => [m.indicador, m])),
      ),
  );
  const fields = Array.from(new Set(metrics.flatMap((m) => Array.from(m.keys()))))
    .map((id) => metrics.map((m) => m.get(id)))
    .filter((row) => row.some((m) => m && norm(m.rotulo).includes(norm(term))));
  return (
    <div className="space-y-4 text-sm">
      {other.length < 3 && (
        <PlacePicker
          label="Adicionar cidade ou estado"
          exclude={[base.id, ...other]}
          pick={(item) => update([...other, item.id])}
        />
      )}
      {other.length > 0 && (
        <div className="flex gap-2 flex-wrap">
          {other.map((id) => (
            <button
              key={id}
              className="text-accent"
              onClick={() => update(other.filter((i) => i !== id))}
            >
              {places.find((p) => p.id === id)?.nome || id} ×
            </button>
          ))}
        </div>
      )}
      {(a.error || b.error || c.error) && <p role="alert">{a.error || b.error || c.error}</p>}
      {places.length < 2 ? (
        other.length ? (
          <p>Carregando comparação…</p>
        ) : (
          <Similar place={base} add={(id) => update([id])} navigate={navigate} />
        )
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <select
              className={field}
              aria-label="Tema da comparação"
              value={topic}
              onChange={(e) => filter(e.target.value)}
            >
              <option value="resumo">Destaques</option>
              <option value="">Todos os temas</option>
              {themes.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <input
              type="search"
              className={field + ' flex-auto'}
              placeholder="Filtrar indicadores"
              aria-label="Filtrar indicadores"
              value={term}
              onChange={(e) => {
                if (topic === 'resumo') filter('');
                search(e.target.value);
              }}
            />
          </div>
          <div className="overflow-auto max-h-[62vh]">
            <table className="w-full text-left">
              <thead className="sticky top-0 bg-canvas z-10">
                <tr>
                  <th className="font-medium min-w-36">Indicador</th>
                  {places.map((p) => (
                    <th key={p.id} className="min-w-36 py-2 px-3 font-medium">
                      <button
                        className="text-accent"
                        onClick={() =>
                          navigate(
                            p.nivel === 'uf' ? '' : p.id,
                            p.nivel === 'uf' ? 'mapa' : 'lista',
                            p.sigla_uf || '',
                          )
                        }
                      >
                        {p.nome} ↗
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {fields.map((row) => {
                  const m = row.find(Boolean)!;
                  const nums = row.flatMap((c) => (typeof c?.valor === 'number' ? [c.valor] : []));
                  const largest = Math.max(...nums);
                  return (
                    <tr className="border-t border-line" key={m.indicador}>
                      <th className="font-normal py-2 pr-3" title={m.fonte || undefined}>
                        {m.rotulo}
                        <small className="block text-muted">{m.periodo}</small>
                      </th>
                      {row.map((c, j) => (
                        <td
                          key={places[j].id}
                          className={
                            'p-3 ' +
                            (c?.valor === largest && largest > Math.min(...nums)
                              ? 'font-semibold text-accent'
                              : '')
                          }
                        >
                          {c ? valorLinha(c.valor, c.unidade, true) : '—'}
                          {typeof c?.valor === 'number' && c.valor >= 0 && largest > 0 && (
                            <Bar value={c.valor} max={largest} />
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!fields.length && <p>Nenhum indicador encontrado.</p>}
          </div>
        </>
      )}
    </div>
  );
}

function Similar({
  place,
  add,
  navigate,
}: {
  place: Lugar;
  add: (id: string) => void;
  navigate: Navigate;
}) {
  if (!place.parecidos?.length) return null;
  return (
    <section className="mt-6 text-sm">
      <h3 className="section-title mb-2">Cidades semelhantes</h3>
      {place.parecidos.map((p) => (
        <div key={p.id} className="flex flex-wrap gap-3 items-center border-b border-line py-3">
          <button
            className="mr-auto font-medium hover:text-accent"
            onClick={() => navigate(p.id, 'mercado')}
          >
            {p.nome} · {p.sigla_uf}
          </button>
          <button onClick={() => add(p.id)}>Comparar</button>
          <button className="text-accent" onClick={() => navigate(p.id, 'lista')}>
            Ver empresas
          </button>
        </div>
      ))}
    </section>
  );
}
function Profile({
  place,
  add,
  navigate,
}: {
  place: Lugar;
  add: (id: string) => void;
  navigate: Navigate;
}) {
  const [q, type] = useState('');
  const [topic, change] = useState('');
  const themes = ordenarTemas(place.temas);
  const matches = themes
    .flatMap((t) => t.indicadores)
    .filter(
      (m) => temValor(m) && norm([m.rotulo, m.descricao, m.indicador].join(' ')).includes(norm(q.trim())),
    );
  const choice = themes.find((t) => t.tema === topic);
  return (
    <section className="text-sm min-w-0">
      <div className="flex flex-wrap gap-2">
        <select
          className={field}
          aria-label="Tema dos indicadores"
          value={topic}
          onChange={(e) => {
            type('');
            change(e.target.value);
          }}
        >
          <option value="">Destaques</option>
          {themes.map((t) => (
            <option key={t.tema}>{t.tema}</option>
          ))}
        </select>
        <input
          className={field + ' flex-auto'}
          placeholder="Procurar indicador"
          aria-label="Procurar indicador"
          type="search"
          value={q}
          onChange={(e) => type(e.target.value)}
        />
      </div>
      {q.trim() ? (
        matches.length ? (
          <CampoTabela campos={matches} nivel={place.nivel} />
        ) : (
          <p className="my-5">Nenhum indicador encontrado.</p>
        )
      ) : choice ? (
        <TemaSecao
          key={choice.tema}
          tema={choice.tema}
          nivel={place.nivel}
          id="tema"
          principais={choice.principais}
          campos={choice.indicadores}
        />
      ) : (
        <>
          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-5 mt-5">
            {place.resumo.map((m) => (
              <CampoCard key={m.indicador} campo={m} nivel={place.nivel} />
            ))}
          </dl>
          {place.insights.length > 0 && (
            <ul className="space-y-2 border-t border-line mt-5 pt-4">
              {place.insights.map((insight) => (
                <li key={insight.texto} title={insight.fonte || undefined}>
                  {insight.texto}
                </li>
              ))}
            </ul>
          )}
          <Similar place={place} navigate={navigate} add={add} />
        </>
      )}
      {place.avisos.length > 0 && (
        <details className="mt-4 text-muted">
          <summary>Notas sobre os dados</summary>
          {place.avisos.map((x) => (
            <p key={x} className="my-2">
              {x}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
export function MarketPanel({ id, uf, navigate }: { id: string; uf: string; navigate: Navigate }) {
  const base = usePlace(id || uf);
  const [tab, set] = useState(id || uf ? 'Visão geral' : 'Ranking');
  const [other, update] = useState<string[]>([]);
  const place = base.data;
  if (!id && !uf) return <Ranking navigate={navigate} />;
  if (!place) return <p>{base.error || 'Carregando indicadores…'}</p>;
  return (
    <>
      <div className="flex flex-wrap gap-x-5 gap-y-2 items-center mb-5 text-sm">
        {['Visão geral', ...(id ? ['Evolução'] : []), 'Comparar', 'Ranking'].map((name) => (
          <button
            className="text-muted hover:text-ink aria-pressed:text-accent aria-pressed:font-semibold"
            aria-pressed={tab === name}
            key={name}
            onClick={() => set(name)}
          >
            {name}
          </button>
        ))}
        <button className="ml-auto text-accent" onClick={() => navigate(id, id ? 'lista' : 'mapa', uf)}>
          {id ? 'Ver empresas' : 'Ver cidades'} →
        </button>
      </div>
      {tab === 'Ranking' ? (
        <Ranking navigate={navigate} uf={uf} />
      ) : tab === 'Comparar' ? (
        <Compare base={place} navigate={navigate} other={other} update={update} />
      ) : tab === 'Evolução' ? (
        <Evolucao lugar={place} />
      ) : (
        <Profile
          place={place}
          navigate={navigate}
          add={(id) => {
            update([id]);
            set('Comparar');
          }}
        />
      )}
    </>
  );
}
