import { useState } from 'react';
import { useQuery } from './catalog';
import { field, norm, IndicadorMeta, Normalizar } from './territory';

export function useMetrics(level: string, requested: string, defaultKey = 'indice_poder_consumo') {
  const result = useQuery<IndicadorMeta[]>(
    level ? 'territory/meta/indicadores?nivel=' + level + '&somente_mapa=true' : '',
  );
  const items = (result.data || []).filter((m) => m.numerico);
  const metric =
    items.find((m) => m.indicador === requested) ||
    items.find((m) => m.indicador === defaultKey) ||
    items[0];
  return { items, metric, error: result.error };
}

export function Indicators({
  items,
  value,
  choose,
}: {
  items: IndicadorMeta[];
  value: string;
  choose: (key: string) => void;
}) {
  const [q, search] = useState('');
  const [expanded, set] = useState(false);
  const groups = new Map<string, IndicadorMeta[]>();
  const current = items.find((m) => m.indicador === value);
  for (const m of items) {
    if (q && !norm([m.tema, m.rotulo, m.descricao, m.indicador].join(' ')).includes(norm(q))) continue;
    if (!groups.has(m.tema)) groups.set(m.tema, []);
    groups.get(m.tema)!.push(m);
  }
  const close = () => {
    set(false);
    search('');
  };
  return (
    <div
      className="relative min-w-0 flex-1 basis-56 col-span-2"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
      }}
    >
      <button
        aria-label="Escolher indicador"
        aria-expanded={expanded}
        className={field + ' w-full flex gap-2 justify-between items-center'}
        onClick={() => (expanded ? close() : set(true))}
      >
        <span className="text-left break-words">{current?.rotulo || 'Indicador'}</span>
        <span aria-hidden>⌄</span>
      </button>
      {expanded && (
        <div className="absolute w-full min-w-[min(270px,80vw)] left-0 z-30 top-full bg-white border border-rule p-2">
          <input
            type="search"
            autoFocus
            aria-label="Procurar indicador"
            className={field + ' w-full mb-1'}
            placeholder="Procurar indicador"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          <div className="max-h-60 overflow-y-auto">
            {Array.from(groups).map(([topic, list]) => (
              <div key={topic}>
                <div className="text-xs text-muted px-2 py-1.5 bg-soft">{topic}</div>
                {list.map((m) => (
                  <button
                    className="w-full block px-2 py-2 text-left text-sm hover:text-accent aria-pressed:text-accent"
                    aria-pressed={value === m.indicador}
                    key={m.indicador}
                    onClick={() => {
                      choose(m.indicador);
                      close();
                    }}
                  >
                    {m.rotulo}
                    {m.periodo ? ' · ' + m.periodo : ''}
                  </button>
                ))}
              </div>
            ))}
            {!groups.size && <p className="p-2 text-sm text-muted">Nenhum indicador encontrado.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
export function Scale({
  metric,
  value,
  set,
}: {
  metric?: IndicadorMeta;
  value: Normalizar;
  set: (n: Normalizar) => void;
}) {
  if (!metric?.normalizacoes?.some((n) => n !== 'total')) return null;
  return (
    <select
      aria-label="Escala"
      value={value}
      className={field}
      onChange={(e) => set(e.target.value as Normalizar)}
    >
      <option value="total">Total</option>
      {metric.normalizacoes.includes('per_capita') && <option value="per_capita">Por população</option>}
      {metric.normalizacoes.includes('por_km2') && <option value="por_km2">Por km²</option>}
    </select>
  );
}
export function Bar({ value, max }: { value: number; max: number }) {
  return (
    <span className="block h-1 bg-soft mt-1.5" aria-hidden>
      <span
        className="block h-full bg-accent"
        style={{ width: (max ? Math.min(100, (100 * Math.abs(value)) / max) : 0) + '%' }}
      />
    </span>
  );
}
