'use client';
import { useState } from 'react';
import Link from 'next/link';
import { readCsv } from '@/lib/read-csv';
import { ChooseClient, Save, request, useLoad, money, link, date } from './common';
type Results = {
  weeks: { items: number; acted: number; reviewed: number; useful: number }[];
  origins: { origin: string; companies: number; qualified: number; cost: string }[];
  total: number;
  useful: number;
  reviewed: number;
  acted: number;
  elapsed: number;
  positive: number;
  resumed: number;
  qualified: number;
  eligible: number;
  observing: number;
  unlinked: number;
  money: { spend: string; media: string; ai: string; revenue: string };
  stalled: { id: string; name: string; subject: string; occurred_at: string }[];
  sample: { id: string; subject: string; evidence: string; sent_at: string }[];
  sources: { source: string; cost: string; wins: number; meetings: number; proposals: number }[];
};
function Rate({
  label,
  part,
  total,
  note,
}: {
  label: string;
  part: number;
  total: number;
  note: string;
}) {
  const value = total ? Math.round((part * 100) / total) : 0;
  return (
    <div className="border-b border-line py-4 grid grid-cols-[1fr_auto] gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(90px,25%)_130px] items-center">
      <div>
        <h3 className="font-semibold">{label}</h3>
        <p className="text-xs text-muted mt-1">{note}</p>
      </div>
      <div className="hidden sm:block h-1 bg-line">
        <div className="h-full bg-accent" style={{ width: value + '%' }} />
      </div>
      <span className="text-right tabular-nums">
        {total ? value + '%' : '—'}
        <small className="block text-muted">
          {part} de {total}
        </small>
      </span>
    </div>
  );
}
export function EventsFile({
  client,
  refresh,
  file: input,
}: {
  client: string;
  refresh: () => void;
  file?: File;
}) {
  type Batch = { added: number; known: number; cost: string; revenue: string };
  const [preview, set] = useState<Batch & { csv: string }>();
  return (
    <details open className="mt-4">
      <summary className="cursor-pointer font-medium">Importar vendas, propostas, perdas e mídia</summary>
      <div className="mt-3 max-w-xl">
        {preview ? (
          <Save
            label="Confirmar registros"
            submit={async () => {
              await request(client, { action: 'outcomes', apply: true, csv: preview.csv });
              set(undefined);
              refresh();
            }}
          >
            <p>
              {preview.added} novos · {preview.known} já registrados · {money(preview.cost)} em mídia ·{' '}
              {money(preview.revenue)} em vendas
            </p>
            <p>Vendas e perdas interrompem a prospecção automática da empresa.</p>
            <button type="button" className={link} onClick={() => set(undefined)}>
              Trocar arquivo
            </button>
          </Save>
        ) : (
          <Save
            label="Conferir eventos"
            submit={async (f) => {
              const file = input || (f.get('file') as File);
              if (file.size > 2000000) throw Error('O limite é de 2 MB.');
              const csv = await readCsv(file);
              set({ ...(await request<Batch>(client, { action: 'outcomes', csv, apply: false })), csv });
            }}
          >
            <p>
              Use empresas do Radar, um ID permanente por evento e datas dos últimos 90 dias com fuso
              horário. Informe venda ou midia em centavos. Use zero para proposta e perda.
            </p>
            <a
              className={link}
              download="eventos.csv"
              href={
                'data:text/csv;charset=utf-8,' +
                encodeURIComponent('id;cnpj;tipo;data;centavos;referencia\r\n')
              }
            >
              Baixar modelo CSV
            </a>
            {!input && (
              <input
                type="file"
                name="file"
                aria-label="Arquivo de eventos"
                required
                accept=".csv"
                className="w-full"
              />
            )}
          </Save>
        )}
      </div>
    </details>
  );
}
function Report({ client, mode }: { client: string; mode: string }) {
  const { data: config } = useLoad<{ admin: boolean }>(client);
  const { data: r, status } = useLoad<Results>(client, 'results');
  if (!r || status) return status;
  return (
    <div className="py-6 space-y-8 text-sm">
      {mode === 'recovery' && (
        <>
          <div>
            <h2 className="section-title">Recuperação em 90 dias</h2>
            <p className="text-copy mt-2">
              {r.total} sugestões · {r.observing} empresas em observação · {r.unlinked} itens sem empresa
              confirmada
            </p>
            <Rate
              label="Sugestões úteis"
              note="Avaliações registradas na fila Hoje"
              part={r.useful}
              total={r.reviewed}
            />
            <Rate
              label="Ação em até 24 horas"
              note="Retomada enviada ou reunião entre os itens prontos com um dia completo"
              part={r.acted}
              total={r.elapsed}
            />
            <Rate
              label="Resposta positiva em até 14 dias"
              note="Empresas com interesse identificado após o envio"
              part={r.positive}
              total={r.resumed}
            />
            <Rate
              label="Reunião qualificada em até 30 dias"
              note="Empresas com presença, necessidade e próximo passo registrados"
              part={r.qualified}
              total={r.eligible}
            />
            <p className="mt-3 text-xs text-muted">
              Cada taxa usa apenas janelas completas. Os resultados por empresa exigem vínculo confirmado.
            </p>
            <details open className="mt-4">
              <summary className="cursor-pointer font-medium">Critérios para ampliar o piloto</summary>
              <p className="my-3 text-copy">
                Nas duas últimas semanas com 24 horas completas, buscamos 20 avaliações por semana, 80% de
                utilidade e 70% de ações. Confira as reuniões e qualquer contato indevido antes de
                ampliar.
              </p>
              {r.weeks.map((w, i) => (
                <p key={i} className="border-b border-line py-2">
                  {i ? 'Última semana' : 'Semana anterior'} · {w.useful} úteis de {w.reviewed} avaliações
                  · {w.acted} ações em {w.items} itens prontos ·{' '}
                  {w.reviewed < 20
                    ? 'Amostra insuficiente'
                    : w.useful >= 0.8 * w.reviewed && w.acted >= 0.7 * w.items
                      ? 'Metas atingidas'
                      : 'Revisar seleção'}
                </p>
              ))}
            </details>
          </div>
        </>
      )}{' '}
      {mode === 'origins' &&
        (r.origins.length ? (
          <section>
            <h2 className="section-title">Primeira sugestão por empresa</h2>
            <p className="mt-2 text-copy">
              Reuniões e custos registrados nos 30 dias seguintes, agrupados por origem. Uma empresa entra
              uma única vez.
            </p>
            {r.origins.map((s) => (
              <p key={s.origin} className="border-b border-line py-3">
                {s.origin} · {s.qualified} de {s.companies} empresas qualificadas ·{' '}
                {s.qualified
                  ? money(Number(s.cost) / s.qualified) + ' por empresa qualificada'
                  : money(s.cost) + ' registrados'}
              </p>
            ))}
          </section>
        ) : (
          <p>Sem sugestões por empresa neste período.</p>
        ))}{' '}
      {mode === 'revenue' && (
        <section>
          <h2 className="section-title mb-3">Custos e vendas</h2>
          <p>
            Gasto registrado de {money(r.money.spend)} · Vendas de {money(r.money.revenue)} · IA de US${' '}
            {(Number(r.money.ai) / 1000000).toFixed(4)}
          </p>
          {Number(r.money.media) > 0 && (
            <p className="mt-2 text-copy">
              Mídia registrada de {money(r.money.media)}. Confira as empresas com investimento sem avanço
              no Radar.
            </p>
          )}
          {r.sources.map((s) => (
            <p key={s.source} className="py-3 border-b border-line">
              {s.source === 'manual' ? 'Registros manuais' : s.source} · {s.proposals} propostas ·{' '}
              {s.wins} vendas · {money(s.cost)}
            </p>
          ))}
          {config?.admin && (
            <a href="/imports" className={link}>
              Importar resultados
            </a>
          )}
        </section>
      )}{' '}
      {mode === 'review' && (
        <>
          {!!r.stalled.length && (
            <section>
              <h2 className="section-title">Propostas sem retorno</h2>
              <p className="text-copy my-2">
                Sem nova mensagem ou compromisso aberto após pelo menos sete dias. Confira a conversa
                antes de retomar.
              </p>
              {r.stalled.map((s) => (
                <Link
                  key={s.id}
                  className="py-3 block border-b border-line"
                  href={'/unibox?threadId=' + s.id}
                >
                  <span className={link}>{s.name}</span> · {date(s.occurred_at)}
                  <span className="block truncate text-copy">{s.subject}</span>
                </Link>
              ))}
            </section>
          )}
          <section>
            <h2 className="section-title">Fora da fila</h2>
            <p className="text-copy my-2">
              Amostra diária de conversas para conferir oportunidades que passaram despercebidas.
            </p>
            {r.sample.length ? (
              r.sample.map((s) => (
                <Link
                  key={s.id}
                  href={'/unibox?threadId=' + s.id}
                  className="py-3 block border-b border-line"
                >
                  <span className={link}>{s.subject}</span> · {date(s.sent_at)}
                  <span className="block truncate text-copy">{s.evidence}</span>
                </Link>
              ))
            ) : (
              <p className="text-muted">Sem conversas para revisar.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
export default function Results({ client, mode }: { client: string; mode: string }) {
  return client ? <Report key={client} client={client} mode={mode} /> : <ChooseClient />;
}
