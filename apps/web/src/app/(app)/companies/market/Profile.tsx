'use client';
import { useMemo, useState } from 'react';
import { useQuery } from './catalog';
import { SeriesChart, type SerieLinha } from './series-chart';
import {
  compacto,
  essenciais,
  posicaoTexto,
  temValor,
  valorLinha,
  valorTexto,
  type Campo,
  type Lugar,
  type Nivel,
} from './territory';

const SELO: Record<string, string> = { estimado: 'estimado', amostral: 'amostra' };
const nf1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

/** Onde o lugar fica entre todos: a barra enche até a parcela de lugares com valor igual ou menor; o risco marca a metade. */
function Regua({ p }: { p: number | null }) {
  if (p === null || p === undefined) return null;
  return (
    <div className="relative h-[3px] bg-line mt-3" aria-hidden>
      <div
        className="absolute inset-y-0 left-0 bg-accent"
        style={{ width: `${Math.max(1.5, Math.min(100, p))}%` }}
      />
      <div className="absolute -top-[3px] -bottom-[3px] left-1/2 w-px bg-muted" />
    </div>
  );
}

export function CampoCard({
  campo,
  nivel,
  grande = false,
}: {
  campo: Campo;
  nivel: Nivel;
  grande?: boolean;
}) {
  const v = valorTexto(campo.valor, campo.unidade);
  const pos = posicaoTexto(campo, nivel);
  const dica = [campo.descricao, campo.fonte ? `Fonte: ${campo.fonte}` : null].filter(Boolean).join('\n');
  return (
    <div className="border-t border-rule pt-3 min-w-0" title={dica}>
      <dt className="text-sm text-muted flex items-baseline gap-2">
        <span className="truncate">{campo.rotulo_curto || campo.rotulo}</span>
        {campo.selo && SELO[campo.selo] && (
          <span className="text-xs normal-case tracking-normal text-warning shrink-0">
            {SELO[campo.selo]}
          </span>
        )}
      </dt>
      <dd className="mt-2.5">
        <span
          className={`${grande ? 'text-2xl font-semibold' : 'text-[1.4375rem] font-semibold tracking-[-0.03em] tabular-nums leading-none'} break-words`}
        >
          {v.num}
        </span>
        {v.sufixo && <span className="ml-2 text-[0.8125rem] text-copy">{v.sufixo}</span>}
        <Regua p={typeof campo.valor === 'number' ? campo.percentil_br : null} />
        <span className="block text-xs text-muted mt-2">
          {[pos, campo.periodo].filter(Boolean).join(' · ')}
        </span>
      </dd>
    </div>
  );
}

const COLS = 'md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)]';

export function CampoTabela({ campos, nivel }: { campos: Campo[]; nivel: Nivel }) {
  return (
    <ul className="mt-2">
      <li
        className={`hidden md:grid ${COLS} gap-4 border-b border-line py-2 text-xs text-muted uppercase`}
      >
        <span>Indicador</span>
        <span>Valor</span>
        <span>Posição</span>
        <span>Período e fonte</span>
      </li>
      {campos.map((c) => (
        <li
          key={c.indicador}
          className={`grid ${COLS} gap-x-4 gap-y-0.5 border-b border-line py-2.5 items-baseline`}
        >
          <span className="min-w-0" title={c.descricao ?? undefined}>
            <span className="font-medium">{c.rotulo}</span>
            {c.selo && SELO[c.selo] && <span className="text-xs text-warning ml-2">{SELO[c.selo]}</span>}
          </span>
          <span className="tabular-nums">{valorLinha(c.valor, c.unidade)}</span>
          <span className="text-xs text-muted">
            {posicaoTexto(c, nivel)?.replace(' maior entre ', ' de ') ?? ''}
          </span>
          <span className="text-[13px] text-copy min-w-0 truncate" title={c.fonte ?? undefined}>
            {[c.periodo, c.fonte].filter(Boolean).join(' · ')}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Um tema da ficha: os números que importam primeiro; o resto fica a um clique, sem as linhas vazias. */
export function TemaSecao({
  tema,
  principais,
  campos,
  nivel,
  id,
}: {
  tema: string;
  principais?: string[];
  campos: Campo[];
  nivel: Nivel;
  id: string;
}) {
  const [aberto, setAberto] = useState(false);
  const comValor = useMemo(
    () => campos.filter(temValor).sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR')),
    [campos],
  );
  const topo = useMemo(() => essenciais(principais, campos), [principais, campos]);
  const semDado = campos.length - comValor.length;
  if (!comValor.length) return null;
  return (
    <section id={id} className="pt-5 scroll-mt-28 text-sm">
      <h2 className="section-title">{tema}</h2>
      <dl className="mt-6 grid grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-8">
        {topo.map((c) => (
          <CampoCard key={c.indicador} campo={c} nivel={nivel} />
        ))}
      </dl>
      {comValor.length > topo.length && (
        <button
          className="mt-6 text-xs text-copy hover:text-ink underline underline-offset-4"
          onClick={() => setAberto((v) => !v)}
          aria-expanded={aberto}
        >
          {aberto
            ? 'MOSTRAR SÓ O PRINCIPAL'
            : `VER OS ${comValor.length} INDICADORES DE ${tema.toUpperCase()}`}
        </button>
      )}
      {aberto && (
        <>
          <CampoTabela campos={comValor} nivel={nivel} />
          {semDado > 0 && (
            <p className="mt-3 text-[13px] text-muted">
              Outros {semDado} indicadores deste tema não têm dado para este lugar.
            </p>
          )}
        </>
      )}
    </section>
  );
}

interface SerieMeta {
  indicador: string;
  rotulo: string;
  unidade: string | null;
  tema: string | null;
  descricao: string | null;
  ano_min: number;
  ano_max: number;
}
interface SeriePontoApi {
  ano: number;
  valor: number | null;
  data_ref: string | null;
  periodo_parcial: boolean;
  fonte: string | null;
}
interface SerieLugar {
  indicador: string;
  municipio: SeriePontoApi[];
  uf: SeriePontoApi[];
  brasil: SeriePontoApi[];
  aviso?: string | null;
}

/** Evolução de um indicador ano a ano. Sozinho, no valor real; comparado com o estado e o país, em base 100. */
export function Evolucao({ lugar }: { lugar: Lugar }) {
  const [chosen, setIndicador] = useState('cnpj_aberturas');
  const [comparar, setComparar] = useState(false);
  const lista = useQuery<SerieMeta[]>('territory/serie/indicadores');
  const opcoes = useMemo(() => (lista.data ?? []).filter((s) => s.ano_max > s.ano_min), [lista.data]);
  const indicador = opcoes.some((s) => s.indicador === chosen) ? chosen : opcoes[0]?.indicador || '';
  const serie = useQuery<SerieLugar>(
    indicador ? 'territory/serie/lugar/' + lugar.id + '?indicador=' + encodeURIComponent(indicador) : '',
  );
  const grupos = useMemo(() => {
    const g = new Map<string, SerieMeta[]>();
    for (const s of opcoes) g.set(s.tema ?? 'Outros', [...(g.get(s.tema ?? 'Outros') ?? []), s]);
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
  }, [opcoes]);
  const meta = opcoes.find((s) => s.indicador === indicador);
  const d = serie.data;
  const doLugar = (d?.municipio ?? []).filter((p) => p.valor !== null);
  const unidade = meta?.unidade ?? null;
  const fmt = (v: number) => valorLinha(v, unidade);
  // no eixo vai só o número (com R$ ou % quando for o caso); a unidade por extenso fica no texto ao lado
  const fmtEixo = (v: number) => valorTexto(v, unidade).num;
  const nomeUnidade = valorTexto(1, unidade).sufixo;

  // variação entre o primeiro e o último ano cheio: é o número que resume o gráfico
  const cheios = doLugar.filter((p) => !p.periodo_parcial);
  const ini = cheios[0];
  const fim = cheios[cheios.length - 1];
  const variacao =
    ini && fim && ini.ano !== fim.ano && ini.valor
      ? (((fim.valor as number) - ini.valor) / Math.abs(ini.valor)) * 100
      : null;
  const parcial = doLugar.find((p) => p.periodo_parcial);

  const linhas: SerieLinha[] = useMemo(() => {
    if (!d) return [];
    const pts = (l: SeriePontoApi[]) =>
      l.map((p) => ({ ano: p.ano, valor: p.valor, parcial: p.periodo_parcial }));
    if (!comparar) return [{ nome: lugar.nome, papel: 'destaque', pontos: pts(d.municipio) }];
    const todas = [
      { nome: lugar.nome, papel: 'destaque' as const, l: d.municipio },
      { nome: lugar.nome_uf ?? lugar.sigla_uf ?? 'Estado', papel: 'contexto' as const, l: d.uf },
      { nome: 'Brasil', papel: 'fundo' as const, l: d.brasil },
    ].filter((s) => s.l.some((p) => p.valor !== null));
    // base 100 no primeiro ano em que todas têm valor: escalas diferentes não cabem no mesmo eixo
    const base = [...new Set(todas.flatMap((s) => s.l.map((p) => p.ano)))]
      .sort((a, b) => a - b)
      .find((ano) => todas.every((s) => s.l.some((p) => p.ano === ano && p.valor)));
    if (base === undefined) return [];
    return todas.map((s) => {
      const ref = s.l.find((p) => p.ano === base)!.valor as number;
      return {
        nome: s.nome,
        papel: s.papel,
        pontos: s.l
          .filter((p) => p.ano >= base)
          .map((p) => ({
            ano: p.ano,
            valor: p.valor === null ? null : (p.valor / ref) * 100,
            parcial: p.periodo_parcial,
          })),
      };
    });
  }, [d, comparar, lugar]);

  return (
    <section id="evolucao" aria-label="Evolução" className="scroll-mt-28 text-sm">
      <div className="mt-5 flex flex-wrap items-end gap-x-6 gap-y-3">
        <label className="min-w-0 w-full sm:w-[340px]">
          <span className="text-sm text-muted block mb-1.5">Indicador</span>
          <select
            className="w-full px-3 py-2 border border-rule"
            value={indicador}
            onChange={(e) => setIndicador(e.target.value)}
          >
            {grupos.map(([tema, itens]) => (
              <optgroup key={tema} label={tema}>
                {itens.map((s) => (
                  <option key={s.indicador} value={s.indicador}>
                    {s.rotulo}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="flex gap-2">
          {(
            [
              [false, `Só ${lugar.nome}`],
              [true, 'Comparar com estado e Brasil'],
            ] as const
          ).map(([v, l]) => (
            <button
              key={String(v)}
              onClick={() => setComparar(v)}
              aria-pressed={comparar === v}
              className={`border px-2 py-1.5 ${comparar === v ? 'border-accent text-accent' : 'border-rule text-copy hover:border-ink'}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      {!serie.data && !serie.error && (
        <p className="my-4">
          {lista.error || (lista.data && !indicador ? 'Sem série anual.' : 'Buscando série…')}
        </p>
      )}
      {serie.error && <p role="alert">{serie.error}</p>}
      {d && doLugar.length < 2 && (
        <p className="mt-6 text-copy">
          Não há série deste indicador para {lugar.nome}. Escolha outro indicador acima.
        </p>
      )}
      {d && doLugar.length >= 2 && (
        <div className="mt-6 grid lg:grid-cols-[220px_minmax(0,1fr)] gap-x-10 gap-y-6">
          <div>
            {variacao !== null && (
              <>
                <div className="text-2xl font-semibold">
                  {variacao > 0 ? '+' : ''}
                  {nf1.format(variacao)}%
                </div>
                <p className="mt-3 text-[0.875rem] text-copy">
                  de {fmtEixo(ini.valor as number)} para {fmtEixo(fim.valor as number)}
                  {nomeUnidade ? ` ${nomeUnidade}` : ''}, entre {ini.ano} e {fim.ano}
                </p>
              </>
            )}
            {parcial && (
              <p className="mt-3 text-[13px] text-muted">
                {parcial.ano} é parcial
                {/até (\d{2}\/\d{2})/.test(parcial.data_ref ?? '')
                  ? ` (dados até ${/até (\d{2}\/\d{2})/.exec(parcial.data_ref ?? '')![1]})`
                  : ''}
                {'. A variação considera apenas anos completos.'}
              </p>
            )}
            {comparar && (
              <p className="mt-3 text-[13px] text-muted">
                Todas as curvas começam em 100 no primeiro ano em comum.
              </p>
            )}
            {meta?.descricao && <p className="mt-3 text-[13px] text-muted">{meta.descricao}</p>}
          </div>
          <div className="min-w-0">
            <SeriesChart
              series={linhas}
              fmt={comparar ? (v) => nf1.format(v) : fmt}
              fmtEixo={comparar ? (v) => compacto(v) : fmtEixo}
              ariaLabel={`${meta?.rotulo ?? indicador} em ${lugar.nome}, ${doLugar[0].ano} a ${doLugar[doLugar.length - 1].ano}${comparar ? ', comparado com o estado e o Brasil em base 100' : ''}`}
            />
            <details className="mt-3">
              <summary className="text-xs text-muted cursor-pointer hover:text-ink">
                VER EM TABELA
              </summary>
              <div className="overflow-x-auto">
                <table className="mt-3 w-full text-[0.875rem] tabular-nums">
                  <thead>
                    <tr className="text-xs text-muted uppercase text-left border-b border-line">
                      <th className="py-1.5 font-medium">Ano</th>
                      <th className="py-1.5 font-medium">{lugar.nome}</th>
                      <th className="py-1.5 font-medium">{lugar.nome_uf ?? 'Estado'}</th>
                      <th className="py-1.5 font-medium">Brasil</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.municipio.map((p) => {
                      const de = (l: SeriePontoApi[]) => {
                        const v = l.find((x) => x.ano === p.ano)?.valor;
                        return v === null || v === undefined
                          ? '—'
                          : valorLinha(v, meta?.unidade ?? null, true);
                      };
                      return (
                        <tr key={p.ano} className="border-b border-line">
                          <td className="py-1.5 mono">
                            {p.ano}
                            {p.periodo_parcial ? ' (parcial)' : ''}
                          </td>
                          <td className="py-1.5">{de(d.municipio)}</td>
                          <td className="py-1.5">{de(d.uf)}</td>
                          <td className="py-1.5">{de(d.brasil)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </details>
            {doLugar[0].fonte && <p className="mt-3 text-xs text-muted">FONTE / {doLugar[0].fonte}</p>}
          </div>
        </div>
      )}
    </section>
  );
}
