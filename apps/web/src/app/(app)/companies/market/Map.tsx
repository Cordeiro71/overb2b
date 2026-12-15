'use client';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { cellToBoundary, isValidCell, latLngToCell } from 'h3-js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { City, Company, Results, Stats, number, date, useQuery, response } from './catalog';
import { Indicators, Scale, useMetrics, Bar } from './Indicators';
import { field, valorLinha, valorNormalizado, Normalizar, Lugar, Campo, temValor } from './territory';
import { colors, Legend, Values } from './Legend';

type Props = {
  city: City;
  filters: string;
  tiles: string;
  open: (row: Company) => void;
  area: (cell: string, level: number) => void;
  stats?: Stats;
  list: () => void;
  territory: boolean;
  onGroup: (key: string) => void;
};
type Footprint = { ids: string[]; celulas: number; totais: (Campo & { nota: string })[] };
type Coords = [number, number];
type Address = { nome: string; detalhe: string; lat: number; lon: number };

function AddressSearch({ city, go }: { city: City; go: (a: Address) => void }) {
  const [q, enter] = useState('');
  const [term, search] = useState('');
  const results = useQuery<Address[]>(term ? 'territory/geocode?q=' + encodeURIComponent(term) : '');
  return (
    <details className="my-3 text-sm">
      <summary className="text-accent">Localizar endereço</summary>
      <form
        className="flex flex-wrap gap-2 mt-2"
        onSubmit={(e) => {
          e.preventDefault();
          search(q.trim() + ', ' + city.nome + ' ' + city.uf);
        }}
      >
        <input
          type="search"
          aria-label="Rua ou bairro"
          required
          minLength={3}
          maxLength={70}
          placeholder="Rua ou bairro"
          className={field}
          value={q}
          onChange={(e) => {
            enter(e.target.value);
            search('');
          }}
        />
        <button className="btn secondary">Localizar</button>
      </form>
      <p className="text-xs text-muted mt-1">A busca consulta Photon ou Nominatim.</p>
      {results.error ||
        results.data?.map((item, i) => (
          <button
            key={i}
            className="block text-left py-2 hover:text-accent"
            onClick={() => {
              go(item);
              search('');
            }}
          >
            {item.nome} · {item.detalhe}
          </button>
        ))}
      {term && !results.data && !results.error && 'Buscando…'}
      {results.data?.length === 0 && 'Endereço não encontrado.'}
    </details>
  );
}

export default function CompanyMap({
  city,
  filters,
  tiles,
  open,
  area,
  stats,
  list,
  territory,
  onGroup,
}: Props) {
  const node = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [bounds, move] = useState('');
  const [zoom, setZoom] = useState(13);
  const [failed, fail] = useState(false);
  const [layer, show] = useState('points');
  const [markers, check] = useState(true);
  const [tool, draw] = useState('cell');
  const [radius, size] = useState(1000);
  const [vertices, add] = useState<Coords[]>([]);
  const [shape, outline] = useState<Footprint>();
  const [pending, wait] = useState(false);
  const [error, warn] = useState('');
  const [metricKey, choose] = useState('pop_est');
  const [normal, normalize] = useState<Normalizar>('total');
  const [annual, cycle] = useState('2025');
  const [address, locate] = useState<Address>();
  const request = useRef<AbortController | null>(null);
  const [manual, resolution] = useState('');
  const level = manual ? Number(manual) : zoom < 12 ? 7 : 8;
  const params = new URLSearchParams(filters);
  const selected = params.get('h3_r7') || params.get('h3_r8') || '';
  const cells = useMemo(() => selected.split(',').filter(isValidCell), [selected]);
  const sector = params.get('divisao') || params.get('secao') || 'TOTAL';
  const sectorLevel = params.get('divisao') ? 'divisao' : params.get('secao') ? 'secao' : 'total';
  const visible = bounds && zoom >= 10;
  const points = useQuery<Results>(markers && visible ? 'points?' + filters + '&' + bounds : '', 240);
  const {
    metric,
    items,
    error: metaError,
  } = useMetrics(layer === 'context' ? 'h3r' + level : '', metricKey, 'pop_est');
  const scale = metric?.normalizacoes.includes(normal) ? normal : 'total';
  const gridURL =
    layer === 'density'
      ? 'density?' + filters + '&resolucao=' + level
      : layer === 'context' && metric
        ? 'territory/valores?nivel=h3r' +
          level +
          '&indicador=' +
          metric.indicador +
          '&normalizar=' +
          scale +
          '&' +
          bounds
        : layer === 'aberturas' || layer === 'baixas'
          ? 'territory/setor/grade?resolucao=h3r' +
            level +
            '&nivel=' +
            sectorLevel +
            '&codigo=' +
            sector +
            '&ano=' +
            annual +
            '&' +
            bounds
          : '';
  const grid = useQuery<Values & { aberturas?: number[]; baixas?: number[] }>(
    visible ? gridURL : '',
    240,
  );
  const data = grid.data;
  const nums = layer === 'aberturas' || layer === 'baixas' ? data?.[layer] : data?.valores;
  const palette = useMemo(() => colors(nums || []), [nums]);
  const detail = useQuery<Lugar>(
    territory && cells.length === 1 ? 'territory/lugar/h3r' + cells[0][1] + '/' + cells[0] : '',
  );
  const newest = useQuery<Results>(selected ? 'list?' + filters + '&ordem=recentes&limite=10' : '');
  const onMapClick = useRef<(point: L.LatLng) => void>(() => {});
  async function apply(body: object) {
    request.current?.abort();
    const control = new AbortController();
    request.current = control;
    wait(true);
    warn('');
    try {
      const res = await response('territory/area/totais', {
        method: 'POST',
        signal: control.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nivel: 'h3r' + level, ...body }),
      });
      const { data }: { data: Footprint } = await res.json();
      if (control.signal.aborted) return;
      if (!data.celulas) throw new Error('Nenhuma célula dentro do desenho. Amplie a área.');
      if (!data.ids.length)
        throw new Error('Mais de 500 células. Reduza a área ou use a grade regional.');
      outline(data);
      area(data.ids.join(','), level);
      draw('cell');
      add([]);
    } catch (e) {
      if (!control.signal.aborted) warn((e as Error).message);
    } finally {
      if (!control.signal.aborted) wait(false);
    }
  }
  useEffect(() => {
    onMapClick.current = (point) => {
      if (pending) return;
      if (tool === 'circle') {
        void apply({ circulo: { lat: point.lat, lon: point.lng, raio_m: radius } });
        return;
      }
      if (tool === 'polygon') {
        add((prev) => [...prev, [point.lng, point.lat]]);
        return;
      }
      const cell = latLngToCell(point.lat, point.lng, level);
      warn('');
      outline(undefined);
      area(cell === selected ? '' : cell, level);
    };
  });
  useEffect(() => {
    const instance = L.map(node.current!, {
      preferCanvas: true,
      zoomAnimation: false,
      minZoom: 9,
      maxZoom: 18,
      scrollWheelZoom: false,
    }).setView([city.lat, city.lon], 13);
    map.current = instance;
    if (tiles !== 'none') {
      const streets = L.tileLayer(tiles, {
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        noWrap: true,
      })
        .on('tileerror', () => fail(true))
        .addTo(instance);
      L.control.layers({}, { Ruas: streets }, { position: 'topright' }).addTo(instance);
    }
    const update = () => {
      const b = instance.getBounds();
      setZoom(instance.getZoom());
      move(
        new URLSearchParams({
          min_lat: String(b.getSouth()),
          max_lat: String(b.getNorth()),
          min_lon: String(b.getWest()),
          max_lon: String(b.getEast()),
        }).toString(),
      );
    };
    instance.on('moveend', update).on('click', ({ latlng }) => onMapClick.current(latlng));
    update();
    return () => {
      request.current?.abort();
      instance.remove();
      map.current = null;
    };
  }, [city, tiles]);
  useEffect(() => {
    if (!map.current || !address) return;
    map.current.setView([address.lat, address.lon], 15, { animate: false });
    const dot = L.circleMarker([address.lat, address.lon], {
      color: '#111',
      radius: 9,
      interactive: false,
    }).addTo(map.current);
    return () => {
      dot.remove();
    };
  }, [address]);
  useEffect(() => {
    if (!map.current || !cells.length) return;
    const areaLayer = L.featureGroup(
      cells.map((cell) =>
        L.polygon(cellToBoundary(cell), {
          color: '#111',
          fillOpacity: 0.06,
          weight: cells.length > 1 ? 1 : 2,
          interactive: false,
        }),
      ),
    ).addTo(map.current);
    map.current.fitBounds(areaLayer.getBounds(), { padding: [18, 18], maxZoom: 15, animate: false });
    return () => {
      areaLayer.remove();
    };
  }, [cells, city]);
  useEffect(() => {
    if (!map.current || !vertices.length) return;
    const drawing = L.layerGroup().addTo(map.current);
    const points = vertices.map(([lng, lat]): Coords => [lat, lng]);
    for (const point of points)
      L.circleMarker(point, { radius: 4, color: '#111', interactive: false }).addTo(drawing);
    L.polygon(points, { weight: 2, color: '#111', interactive: false }).addTo(drawing);
    return () => {
      drawing.remove();
    };
  }, [vertices]);
  useEffect(() => {
    if (!map.current || !data || !nums) return;
    const overlay = L.layerGroup().addTo(map.current);
    data.ids.forEach((id, i) => {
      if (!isValidCell(id)) return;
      const n = nums[i];
      const tag = document.createElement('span');
      const val =
        layer === 'context'
          ? Object.values(valorNormalizado(n, metric?.unidade || null, scale)).join(' ')
          : valorLinha(n, layer === 'density' ? 'empresas/km²' : layer);
      tag.textContent = [
        data.rotulos?.[i],
        val,
        data.contagens?.[i] ? number(data.contagens[i]) + ' empresas' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      L.polygon(cellToBoundary(id), {
        weight: 0.5,
        color: '#fff',
        fillColor: palette.fill(n),
        fillOpacity: 0.75,
        interactive: tool === 'cell',
      })
        .bindTooltip(tag, { sticky: true })
        .addTo(overlay);
    });
    return () => {
      overlay.remove();
    };
  }, [nums, data, metric, scale, layer, tool]);
  useEffect(() => {
    if (!map.current || !points.data || tool !== 'cell') return;
    const markers = L.layerGroup().addTo(map.current);
    for (const row of points.data.itens) {
      const label = document.createElement('span');
      label.textContent = row.nome_exibicao;
      L.circleMarker([row.lat, row.lon], {
        radius: 5,
        color: '#fff',
        weight: 1.2,
        fillColor: '#0369a1',
        fillOpacity: 0.92,
        bubblingMouseEvents: false,
      })
        .bindTooltip(label)
        .on('click', () => open(row))
        .addTo(markers);
    }
    return () => {
      markers.remove();
    };
  }, [points.data, open, tool, nums]);
  const layerTitle =
    layer === 'context'
      ? metric?.rotulo_curto
      : layer === 'density'
        ? 'Empresas por km²'
        : (layer === 'aberturas' ? 'Aberturas' : 'Baixas') + ' · ' + annual;
  const drawn = shape?.ids.join(',') === selected ? shape.totais : undefined;
  const restored = useQuery<Pick<Footprint, 'totais'>>(
    territory && cells.length > 1 && !drawn ? 'territory/area/celulas?ids=' + selected : '',
  );
  const context =
    drawn ?? restored.data?.totais ?? detail.data?.temas.flatMap((t) => t.indicadores.filter(temValor));
  return (
    <section className="text-sm">
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 items-center my-2">
        <select
          aria-label="Camada do mapa"
          className={field}
          value={layer}
          onChange={(e) => {
            show(e.target.value);
            check(e.target.value === 'points');
          }}
        >
          <option value="points">Empresas</option>
          <option value="density">Densidade empresarial</option>
          {territory && (
            <>
              <option value="context">Indicadores do bairro</option>
              <option value="aberturas">Aberturas por setor</option>
              <option value="baixas">Baixas por setor</option>
            </>
          )}
        </select>
        {layer === 'context' && (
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
        {(layer === 'baixas' || layer === 'aberturas') && (
          <select
            className={field}
            value={annual}
            aria-label="Ano do setor"
            onChange={(e) => cycle(e.target.value)}
          >
            {[2022, 2023, 2024, 2025, 2026].map((n) => (
              <option key={n} value={n}>
                {n}
                {n === 2026 ? ' (parcial)' : ''}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Resolução da grade"
          className={field + ' order-last sm:order-none'}
          value={manual}
          onChange={(e) => resolution(e.target.value)}
        >
          <option value="">Grade auto.</option>
          <option value="7">Região · 5 km²</option>
          <option value="8">Bairro · 0,7 km²</option>
        </select>
        {layer !== 'points' && (
          <label className="flex gap-2 items-center">
            <input type="checkbox" checked={markers} onChange={(e) => check(e.target.checked)} />
            Pontos
          </label>
        )}
        {territory && (
          <select
            className={field + ' sm:ml-auto'}
            aria-label="Selecionar área"
            disabled={pending}
            value={tool}
            onChange={(e) => {
              draw(e.target.value);
              add([]);
              warn('');
            }}
          >
            <option value="cell">Uma célula</option>
            <option value="circle">Raio</option>
            <option value="polygon">Desenhar área</option>
          </select>
        )}
      </div>
      {tool === 'circle' && (
        <label>
          Escolha o centro no mapa.{' '}
          <select
            aria-label="Raio"
            className={field}
            value={radius}
            onChange={(e) => size(+e.target.value)}
          >
            {[1000, 2000, 5000, 10000].map((r) => (
              <option value={r} key={r}>
                {r / 1000} km
              </option>
            ))}
          </select>
        </label>
      )}
      {tool === 'polygon' && (
        <div className="flex items-center flex-wrap gap-3 mb-2">
          <span>Marque ao menos três vértices.</span>
          <button disabled={!vertices.length} onClick={() => add(vertices.slice(0, -1))}>
            Desfazer
          </button>
          <button
            className="btn secondary"
            disabled={vertices.length < 3 || pending}
            onClick={() => apply({ anel: vertices })}
          >
            Filtrar área
          </button>
        </div>
      )}
      {(layer === 'aberturas' || layer === 'baixas') && (
        <p className="text-muted mb-2">
          Histórico de{' '}
          {sector === 'TOTAL'
            ? 'todos os setores'
            : (sectorLevel === 'divisao' ? 'divisão ' : 'seção ') + sector}
          . Os outros filtros se aplicam à lista e aos pontos atuais.
        </p>
      )}
      {nums && <Legend scale={palette} label={layerTitle || ''} />}
      <div className="relative isolate h-[52vh] min-h-80 my-2" ref={node} aria-label="Mapa de empresas" />
      <p role="status" className="text-muted text-xs">
        {error ||
          grid.error ||
          metaError ||
          points.error ||
          (pending
            ? 'Calculando área…'
            : !visible
              ? 'Aproxime o mapa.'
              : gridURL && !grid.data
                ? 'Calculando camada…'
                : markers && tool === 'cell'
                  ? points.data
                    ? number(points.data.itens.length) +
                      ' de ' +
                      number(points.data.total) +
                      ' locais visíveis. Clique fora dos pontos para filtrar a área.'
                    : 'Carregando pontos…'
                  : layer === 'context'
                    ? [metric?.fonte, metric?.periodo, metric?.selo].filter(Boolean).join(' · ')
                    : '')}
        {failed || tiles === 'none' ? ' Mapa de fundo indisponível.' : ''}
      </p>
      {selected && (
        <div className="border-t border-line mt-4 pt-4">
          <div className="flex flex-wrap gap-3 items-center justify-between">
            <h3 className="section-title">
              {detail.data?.nome && detail.data.nome !== selected ? detail.data.nome : 'Área selecionada'}
            </h3>
            <button className="btn" onClick={list}>
              Ver empresas da área
            </button>
          </div>
          <p className="text-muted mt-2">
            {cells.length} {cells.length === 1 ? 'célula' : 'células'} ·{' '}
            {stats
              ? number(stats.total) + ' ativas · ' + number(stats.abertas_12m) + ' abertas em 12 meses'
              : ''}
          </p>
          <div className="grid md:grid-cols-2 gap-6 mt-4">
            <div>
              <h4 className="font-semibold">Por atividade</h4>
              {stats?.grupos.slice(0, 6).map((g) => (
                <button
                  key={g.codigo}
                  className="w-full block py-2 text-left hover:text-accent"
                  onClick={() => onGroup(g.codigo)}
                >
                  <span className="flex gap-3 justify-between">
                    <span>{g.descricao}</span>
                    <span>{number(g.total)}</span>
                  </span>
                  <Bar value={g.total} max={stats.grupos[0].total} />
                </button>
              ))}
            </div>
            <div>
              <h4 className="font-semibold">Mais recentes</h4>
              {newest.error ||
                newest.data?.itens.map((r) => (
                  <button
                    key={r.cnpj}
                    className="w-full flex py-2 gap-2 justify-between text-left border-b border-line hover:text-accent"
                    onClick={() => open(r)}
                  >
                    {r.nome_exibicao}
                    <span className="text-muted">{date(r.data_inicio_atividade)}</span>
                  </button>
                ))}
            </div>
          </div>
          {(detail.error || restored.error) && <p role="alert">{detail.error || restored.error}</p>}
          {context && (
            <details className="pt-4">
              <summary>Indicadores da área · {context.length}</summary>
              <p className="my-2 text-xs text-muted">
                O perfil considera as células inteiras. A lista de empresas respeita os filtros e o
                município.
              </p>
              {context.map((item) => (
                <div
                  key={item.indicador}
                  className="flex gap-2 justify-between py-2 border-t border-line"
                >
                  <span>
                    {item.rotulo}
                    <small className="block text-muted">
                      {[item.periodo, item.fonte, item.selo, 'nota' in item ? item.nota : '']
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </span>
                  <span>{valorLinha(item.valor, item.unidade)}</span>
                </div>
              ))}
            </details>
          )}
        </div>
      )}
      {territory && <AddressSearch city={city} go={(item) => locate({ ...item })} />}
    </section>
  );
}
