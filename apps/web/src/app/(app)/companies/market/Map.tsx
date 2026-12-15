'use client';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { cellToBoundary, isValidCell, latLngToCell } from 'h3-js';
import { useEffect, useState, useRef } from 'react';
import { City, Company, Results, number, useQuery } from './catalog';

export default function CompanyMap({
  city,
  filters,
  tiles,
  open,
  area,
}: {
  city: City;
  filters: string;
  tiles: string;
  open: (row: Company) => void;
  area: (cell: string, level: number) => void;
}) {
  const node = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [bounds, move] = useState('');
  const [failed, fail] = useState(false);
  const select = useRef(area);
  useEffect(() => {
    select.current = area;
  }, [area]);
  const cell =
    new URLSearchParams(filters).get('h3_r7') || new URLSearchParams(filters).get('h3_r8') || '';
  const { data, error } = useQuery<Results>(bounds ? 'points?' + filters + '&' + bounds : '', 200);
  useEffect(() => {
    const instance = L.map(node.current!, {
      preferCanvas: true,
      minZoom: 5,
      maxZoom: 18,
      scrollWheelZoom: false,
    }).setView([city.lat, city.lon], 13);
    map.current = instance;
    if (tiles !== 'none')
      L.tileLayer(tiles, {
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        noWrap: true,
      })
        .on('tileerror', () => fail(true))
        .addTo(instance);
    const update = () => {
      const b = instance.getBounds();
      move(
        new URLSearchParams({
          min_lat: String(b.getSouth()),
          max_lat: String(b.getNorth()),
          min_lon: String(b.getWest()),
          max_lon: String(b.getEast()),
        }).toString(),
      );
    };
    instance.on('moveend', update).on('click', ({ latlng }) => {
      const level = instance.getZoom() < 12 ? 7 : 8;
      select.current(latLngToCell(latlng.lat, latlng.lng, level), level);
    });
    update();
    return () => {
      instance.remove();
      map.current = null;
    };
  }, [city, tiles]);
  useEffect(() => {
    if (!map.current || !isValidCell(cell)) return;
    const outline = L.polygon(cellToBoundary(cell), {
      color: '#0369a1',
      weight: 2,
      interactive: false,
    }).addTo(map.current);
    map.current.fitBounds(outline.getBounds(), { padding: [16, 16] });
    return () => {
      outline.remove();
    };
  }, [cell, city]);
  useEffect(() => {
    if (!map.current || !data) return;
    const layer = L.layerGroup().addTo(map.current);
    for (const row of data.itens) {
      const label = document.createElement('span');
      label.textContent = row.nome_exibicao;
      L.circleMarker([row.lat, row.lon], {
        radius: 6,
        color: '#fff',
        weight: 1.5,
        fillColor: '#0369a1',
        fillOpacity: 0.92,
        bubblingMouseEvents: false,
      })
        .bindTooltip(label)
        .on('click', () => open(row))
        .addTo(layer);
    }
    return () => {
      layer.remove();
    };
  }, [data, open]);
  return (
    <section>
      <div className="relative isolate h-[52vh] min-h-80" ref={node} aria-label="Mapa de empresas" />
      <p role="status" className="my-3 text-sm text-muted">
        {error ||
          (!data
            ? 'Carregando pontos…'
            : number(data.itens.length) +
              (data.itens.length === 1 ? ' ponto visível. ' : ' pontos visíveis. ') +
              (data.total > data.limite ? 'Aproxime para ver os demais. ' : '') +
              'Clique fora dos pontos para filtrar por área.')}
        {failed || tiles === 'none' ? ' Mapa de fundo indisponível.' : ''}
      </p>
    </section>
  );
}
