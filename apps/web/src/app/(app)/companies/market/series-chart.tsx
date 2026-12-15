'use client';
import { useEffect, useMemo, useRef, useState } from 'react';

export interface SeriePonto {
  ano: number;
  valor: number | null;
  parcial?: boolean;
}
export interface SerieLinha {
  nome: string;
  pontos: SeriePonto[];
  /** destaque: o lugar da ficha (verde, cheio). contexto: estado. fundo: país. Cor e traço juntos, nunca só a cor. */
  papel: 'destaque' | 'contexto' | 'fundo';
}

const ESTILO: Record<SerieLinha['papel'], { stroke: string; dash?: string; width: number }> = {
  destaque: { stroke: 'var(--color-accent)', width: 2 },
  contexto: { stroke: 'var(--color-ink)', dash: '6 4', width: 1.5 },
  fundo: { stroke: 'var(--color-muted)', dash: '2 4', width: 1.5 },
};

/** Passos "redondos" para o eixo: 1, 2 ou 5 vezes uma potência de dez. */
function ticks(min: number, max: number, alvo = 4): number[] {
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    min -= pad;
    max += pad;
  }
  const bruto = (max - min) / alvo;
  const pot = Math.pow(10, Math.floor(Math.log10(bruto)));
  const passo = [1, 2, 5, 10].map((m) => m * pot).find((p) => p >= bruto) ?? bruto;
  const ini = Math.floor(min / passo) * passo;
  const out: number[] = [];
  for (let v = ini; v <= max + passo * 0.999; v += passo) out.push(Number(v.toPrecision(12)));
  return out;
}

/**
 * Linha por ano, com eixo, grade discreta, rótulo no fim de cada linha e leitura ao passar o cursor (ou com as setas,
 * com o gráfico em foco). Ano parcial (2026 até novembro) aparece com ponto vazado e trecho tracejado: não se compara
 * com ano cheio.
 */
export function SeriesChart({
  series,
  fmt,
  fmtEixo,
  height = 260,
  ariaLabel,
}: {
  series: SerieLinha[];
  fmt: (v: number) => string;
  fmtEixo: (v: number) => string;
  height?: number;
  ariaLabel: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const anos = useMemo(
    () =>
      [
        ...new Set(series.flatMap((s) => s.pontos.filter((p) => p.valor !== null).map((p) => p.ano))),
      ].sort((a, b) => a - b),
    [series],
  );
  const valores = series.flatMap((s) =>
    s.pontos.map((p) => p.valor).filter((v): v is number => v !== null),
  );
  if (anos.length < 2 || !valores.length) return null;

  const maiorRotulo = series.length > 1 ? Math.max(...series.map((s) => s.nome.length)) : 0;
  const tk = ticks(Math.min(...valores), Math.max(...valores));
  // a margem esquerda acompanha o rótulo mais largo do eixo, para nenhum número sair cortado
  const m = {
    top: 16,
    right: series.length > 1 ? Math.min(150, 16 + maiorRotulo * 6.4) : 20,
    bottom: 30,
    left: 18 + Math.max(...tk.map((v) => fmtEixo(v).length)) * 7.4,
  };
  const w = width - m.left - m.right;
  const h = height - m.top - m.bottom;
  const y0 = tk[0];
  const y1 = tk[tk.length - 1];
  const x = (ano: number) =>
    m.left + (anos.length === 1 ? w / 2 : (anos.indexOf(ano) / (anos.length - 1)) * w);
  const y = (v: number) => m.top + h - ((v - y0) / (y1 - y0 || 1)) * h;

  // rótulos no fim das linhas: afastados entre si para não se sobreporem
  const fins = series
    .map((s) => {
      const ult = [...s.pontos].reverse().find((p) => p.valor !== null);
      return ult ? { s, yy: y(ult.valor as number) } : null;
    })
    .filter((f): f is { s: SerieLinha; yy: number } => !!f)
    .sort((a, b) => a.yy - b.yy);
  for (let i = 1; i < fins.length; i++)
    if (fins[i].yy - fins[i - 1].yy < 14) fins[i].yy = fins[i - 1].yy + 14;

  const anoHover = hover !== null ? anos[hover] : null;
  const mover = (clientX: number) => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return;
    const rel = (clientX - r.left - m.left) / (w || 1);
    setHover(Math.max(0, Math.min(anos.length - 1, Math.round(rel * (anos.length - 1)))));
  };
  // a leitura fica do lado oposto ao fim das linhas: na metade direita do gráfico ela abre para a esquerda
  const tipLeft =
    anoHover === null
      ? 0
      : x(anoHover) > m.left + w / 2
        ? Math.max(8, x(anoHover) - 212)
        : Math.min(x(anoHover) + 12, width - 208);

  return (
    <div
      ref={wrap}
      className="relative outline-none"
      tabIndex={0}
      role="img"
      aria-label={ariaLabel}
      onPointerMove={(e) => mover(e.clientX)}
      onPointerLeave={() => setHover(null)}
      onBlur={() => setHover(null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          setHover((v) =>
            Math.max(
              0,
              Math.min(
                anos.length - 1,
                (v ?? (e.key === 'ArrowRight' ? -1 : anos.length)) + (e.key === 'ArrowRight' ? 1 : -1),
              ),
            ),
          );
        } else if (e.key === 'Escape') setHover(null);
      }}
    >
      <svg width={width} height={height} className="block">
        {tk.map((v) => (
          <g key={v}>
            <line x1={m.left} x2={m.left + w} y1={y(v)} y2={y(v)} stroke="var(--color-line)" />
            <text
              x={m.left - 10}
              y={y(v)}
              textAnchor="end"
              dominantBaseline="middle"
              className="text-xs tabular-nums"
              fill="var(--color-muted)"
            >
              {fmtEixo(v)}
            </text>
          </g>
        ))}
        {anos.map((a) => (
          <text
            key={a}
            x={x(a)}
            y={height - 8}
            textAnchor="middle"
            className="text-xs tabular-nums"
            fill="var(--color-muted)"
          >
            {a}
          </text>
        ))}
        {anoHover !== null && (
          <line x1={x(anoHover)} x2={x(anoHover)} y1={m.top} y2={m.top + h} stroke="var(--color-rule)" />
        )}
        {series.map((s) => {
          const st = ESTILO[s.papel];
          const pts = s.pontos.filter((p) => p.valor !== null && anos.includes(p.ano)) as (SeriePonto & {
            valor: number;
          })[];
          return (
            <g key={s.nome}>
              {pts.slice(1).map((p, i) => (
                <line
                  key={p.ano}
                  x1={x(pts[i].ano)}
                  y1={y(pts[i].valor)}
                  x2={x(p.ano)}
                  y2={y(p.valor)}
                  stroke={st.stroke}
                  strokeWidth={st.width}
                  strokeLinecap="round"
                  strokeDasharray={p.parcial ? '3 4' : st.dash}
                />
              ))}
              {s.papel === 'destaque' &&
                pts.map((p) => (
                  <circle
                    key={p.ano}
                    cx={x(p.ano)}
                    cy={y(p.valor)}
                    r={p.ano === anoHover ? 5 : 4}
                    fill={p.parcial ? 'var(--color-canvas)' : st.stroke}
                    stroke={st.stroke}
                    strokeWidth={2}
                  />
                ))}
            </g>
          );
        })}
        {series.length > 1 &&
          fins.map(({ s, yy }) => (
            <text
              key={s.nome}
              x={m.left + w + 10}
              y={yy}
              dominantBaseline="middle"
              fontSize={12}
              fontWeight={s.papel === 'destaque' ? 600 : 400}
              fill={s.papel === 'destaque' ? 'var(--color-ink)' : 'var(--color-copy)'}
            >
              {s.nome}
            </text>
          ))}
      </svg>
      {anoHover !== null && (
        <div
          className="absolute top-2 w-[200px] bg-canvas border border-rule px-3 py-2 pointer-events-none"
          style={{ left: tipLeft }}
        >
          <div className="text-xs tabular-nums text-muted">{anoHover}</div>
          {series.map((s) => {
            const p = s.pontos.find((pt) => pt.ano === anoHover);
            const st = ESTILO[s.papel];
            return (
              <div key={s.nome} className="mt-1.5 flex items-center gap-2">
                <svg width="16" height="8" aria-hidden className="shrink-0">
                  <line
                    x1="0"
                    x2="16"
                    y1="4"
                    y2="4"
                    stroke={st.stroke}
                    strokeWidth={2}
                    strokeDasharray={st.dash}
                  />
                </svg>
                <span className="min-w-0">
                  <span className="block font-semibold tabular-nums">
                    {p && p.valor !== null ? fmt(p.valor) : 'sem dado'}
                  </span>
                  <span className="block text-[12px] text-copy truncate">
                    {s.nome}
                    {p?.parcial ? ' · ano parcial' : ''}
                  </span>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
