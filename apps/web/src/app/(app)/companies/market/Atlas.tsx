'use client';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useState, useRef, useEffect, useMemo } from 'react';
import { useQuery } from './catalog';
import { field, valorNormalizado, valorLinha, Navigate, Normalizar, State } from './territory';
import { Indicators, Scale, useMetrics } from './Indicators';
import { Values, colors, Legend } from './Legend';

type Series = {
  indicador: string;
  rotulo: string;
  ano_min: number;
  ano_max: number;
  unidade: string;
  fonte: string;
};
export default function Atlas({ uf, navigate }: { uf: string; navigate: Navigate }) {
  const level = uf ? 'municipio' : 'uf';
  const [key, choose] = useState('indice_poder_consumo');
  const [mode, normalize] = useState<Normalizar>('total');
  const [layer, toggle] = useState('atual');
  const history = layer !== 'atual';
  const growth = layer === 'variacao';
  const [start, since] = useState(2022);
  const [at, year] = useState(2025);
  const [historyKey, adjust] = useState('cnpj_aberturas');
  const { items, metric, error } = useMetrics(level, key);
  const scale = metric?.normalizacoes.includes(mode) ? mode : 'total';
  const series = useQuery<Series[]>(history ? 'territory/serie/indicadores?nivel=' + level : '');
  const selected = series.data?.find((s) => s.indicador === historyKey) || series.data?.[0];
  const period = selected
    ? Math.min(selected.ano_max, Math.max(selected.ano_min + Number(growth), at))
    : at;
  const baseline = selected ? Math.max(selected.ano_min, Math.min(start, period - 1)) : start;
  const change = useQuery<{
    linhas: { id: string; variacao_pct: number | null }[];
    aviso_parcial: string | null;
  }>(
    growth && selected && baseline < period
      ? 'territory/serie/crescimento?nivel=' +
          level +
          '&indicador=' +
          selected.indicador +
          '&ano_a=' +
          baseline +
          '&ano_b=' +
          period +
          '&limite=1000' +
          (uf ? '&uf=' + uf : '')
      : '',
  );
  const geometry = useQuery<GeoJSON.FeatureCollection>(
    'territory/geo/' + (uf ? 'municipios?detalhe=medio&uf=' + uf : 'uf?detalhe=baixo'),
  );
  const states = useQuery<State[]>('territory/meta/ufs');
  const values = useQuery<Values>(
    growth
      ? ''
      : history
        ? selected
          ? 'territory/serie/mapa?nivel=' + level + '&indicador=' + selected.indicador + '&ano=' + period
          : ''
        : metric
          ? 'territory/valores?nivel=' +
            level +
            '&indicador=' +
            metric.indicador +
            '&normalizar=' +
            scale +
            (uf ? '&uf=' + uf : '')
          : '',
  );
  const rows = useMemo(() => {
    const data = values.data;
    const numbers = new Map<string, number | null>(
      growth
        ? change.data?.linhas.map((r) => [r.id, r.variacao_pct] as const)
        : data?.ids.map((id, i) => [id, data.valores[i]] as const),
    );
    return (geometry.data?.features || []).map((f) => {
      const id = String(uf ? f.properties?.cod_municipio_ibge : f.properties?.sigla_uf);
      const name = uf
        ? f.properties?.nome_municipio
        : states.data?.find((s) => s.sigla_uf === id)?.nome || id;
      const value = numbers.get(id) ?? null;
      const display = growth
        ? value === null
          ? '—'
          : value.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%'
        : history
          ? valorLinha(value, selected?.unidade || null)
          : Object.values(valorNormalizado(value, metric?.unidade || null, scale)).join(' ');
      return { id, name, value, display, f };
    });
  }, [
    geometry.data,
    values.data,
    change.data,
    growth,
    uf,
    states.data,
    metric,
    scale,
    history,
    selected,
  ]);
  const palette = useMemo(() => colors(rows.map((r) => r.value)), [rows]);
  const node = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [hover, inspect] = useState('');
  const [pick, set] = useState('');
  const [search, query] = useState('');
  useEffect(() => {
    query('');
    inspect('');
    set('');
  }, [uf]);
  const focus = rows.find((r) => r.id === (hover || pick));
  useEffect(() => {
    const instance = L.map(node.current!, {
      preferCanvas: true,
      scrollWheelZoom: false,
      zoomSnap: 0.25,
      attributionControl: false,
    });
    map.current = instance;
    return () => {
      instance.remove();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    if (!map.current || !geometry.data?.features.length) return;
    const b = L.geoJSON(geometry.data).getBounds();
    if (b.isValid()) map.current.fitBounds(b, { padding: [9, 9], animate: false });
  }, [geometry.data]);
  useEffect(() => {
    if (!map.current || !rows.length) return;
    const layer = L.layerGroup().addTo(map.current);
    for (const row of rows) {
      const outline = L.geoJSON(row.f, {
        style: {
          color: '#fafafa',
          weight: uf ? 0.65 : 1.3,
          fillColor: palette.fill(row.value),
          fillOpacity: 1,
        },
      });
      const label = document.createElement('div');
      label.textContent = row.name + ' · ' + row.display;
      outline.bindTooltip(label, { sticky: true });
      outline.on('mouseover', () => {
        inspect(row.id);
        outline.setStyle({ color: '#111', weight: 1.7 });
      });
      outline.on('mouseout', () => {
        inspect('');
        outline.setStyle({ color: '#fafafa', weight: uf ? 0.65 : 1.3 });
      });
      outline.on('click', () => navigate(uf ? row.id : '', 'mapa', uf ? '' : row.id));
      outline.addTo(layer);
    }
    return () => {
      layer.remove();
    };
  }, [rows, palette, uf, navigate]);
  const sorted = rows
    .filter(
      (r) =>
        !search ||
        r.name
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .includes(
            search
              .toLowerCase()
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, ''),
          ),
    )
    .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  return (
    <section className="text-sm">
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Camada territorial"
          className={field}
          value={layer}
          onChange={(e) => toggle(e.target.value)}
        >
          <option value="atual">Indicadores</option>
          <option value="ano">Por ano</option>
          <option value="variacao">Variação entre anos</option>
        </select>
        {history ? (
          <>
            <select
              aria-label="Série do mapa"
              className={field + ' flex-1 basis-52'}
              value={selected?.indicador || ''}
              onChange={(e) => adjust(e.target.value)}
            >
              {series.data?.map((s) => (
                <option key={s.indicador} value={s.indicador}>
                  {s.rotulo}
                </option>
              ))}
            </select>
            {growth && selected && baseline < period && (
              <select
                className={field}
                aria-label="Ano inicial"
                value={baseline}
                onChange={(e) => since(+e.target.value)}
              >
                {Array.from({ length: period - selected.ano_min }, (_, i) => (
                  <option key={i} value={selected.ano_min + i}>
                    De {selected.ano_min + i}
                  </option>
                ))}
              </select>
            )}
            {selected && (
              <select
                className={field}
                aria-label="Ano do mapa"
                value={period}
                onChange={(e) => year(+e.target.value)}
              >
                {Array.from({ length: selected.ano_max - selected.ano_min + 1 }, (_, i) => (
                  <option key={i} value={selected.ano_min + i} disabled={growth && i === 0}>
                    {growth ? 'Até ' : ''}
                    {selected.ano_min + i}
                  </option>
                ))}
              </select>
            )}
          </>
        ) : (
          <>
            <Indicators
              items={items}
              value={metric?.indicador || ''}
              choose={(v) => {
                choose(v);
                normalize('total');
              }}
            />
            <Scale metric={metric} value={scale} set={normalize} />
          </>
        )}
      </div>
      <p className="my-2 text-muted text-xs" role="status">
        {error ||
          geometry.error ||
          values.error ||
          series.error ||
          change.error ||
          (growth
            ? baseline >= period
              ? 'Sem dois anos disponíveis.'
              : !change.data
                ? 'Calculando variação…'
                : change.data.aviso_parcial ||
                  [selected?.fonte, 'Variação em % · base zero sem comparação']
                    .filter(Boolean)
                    .join(' · ')
            : !values.data
              ? 'Carregando…'
              : history
                ? [selected?.fonte, period, values.data.periodo_parcial ? 'Período parcial' : '']
                    .filter(Boolean)
                    .join(' · ')
                : [metric?.fonte, metric?.periodo, metric?.selo].filter(Boolean).join(' · '))}
      </p>
      <div className="grid md:grid-cols-[minmax(0,1fr)_minmax(215px,28%)] gap-4">
        <div
          className="relative isolate h-[46vh] md:h-[55vh] min-h-80 bg-soft"
          ref={node}
          aria-label={uf ? 'Municípios de ' + uf : 'Estados do Brasil'}
        />
        <div className="min-w-0">
          <input
            aria-label="Filtrar lugares"
            className={field + ' w-full'}
            value={search}
            onChange={(e) => query(e.target.value)}
            placeholder={uf ? 'Filtrar cidades' : 'Filtrar estados'}
            type="search"
          />
          <div className="max-h-52 md:max-h-[48vh] overflow-y-auto divide-y divide-line">
            {sorted.map((r) => (
              <button
                key={r.id}
                className={
                  'w-full text-left py-2 px-1 flex justify-between gap-1 items-center hover:text-accent ' +
                  (r.id === focus?.id ? 'bg-soft' : '')
                }
                onFocus={() => set(r.id)}
                onBlur={() => set('')}
                onClick={() => navigate(uf ? r.id : '', 'mapa', uf ? '' : r.id)}
              >
                <span>{r.name}</span>
                <span className="text-xs tabular-nums text-right">{r.display}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <Legend
        scale={palette}
        label={growth ? 'Variação (%)' : (history ? selected?.rotulo : metric?.rotulo_curto) || 'Faixas'}
      />
    </section>
  );
}
