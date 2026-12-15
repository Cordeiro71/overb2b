'use client';
import { useState } from 'react';
import { Save, useLoad, request, field, grid, link, money, form } from './common';
type Study = {
  forecast: Forecast | null;
  campaign: {
    assumptions: Record<string, number>;
    original: string;
    variant?: string;
    ended_at?: string;
    qualified: number;
    daily_max_leads: number;
  };
  ready: number;
  available: number;
  newLeads: number;
  perDay: number;
  inside: boolean;
  mx: { mx_provider: string; n: number }[];
  trial: { arm: string; delivered: number; complete: number; qualified: number }[];
};
const specs = [
  ['target', 'Reuniões qualificadas', 12],
  ['qualified', 'Qualificação após agendamento (%)', 75],
  ['booking', 'Agendamento após interesse (%)', 50],
  ['positive', 'Resposta positiva (%)', 3],
  ['messages', 'Mensagens por empresa', 2.5],
  ['days', 'Dias de envio', 20],
  ['daily', 'Mensagens livres por caixa/dia', 25],
  ['slots', 'Horários do vendedor', 16],
  ['maxAcquisition', 'CAC máximo (R$)', 0],
  ['close', 'Fechamento observado (%)', 0],
  ['effort', 'Esforço por reunião (R$)', 0],
] as const;
type Forecast = {
  companies: number;
  bookings: number;
  positive: number;
  messages: number;
  boxes: number;
  slotGap: number;
  ceiling: number | null;
};
function Simulator({ client }: { client: string }) {
  const [result, set] = useState<{ flags: string[]; objection: string }>();
  return (
    <div className="space-y-4">
      <Save
        label="Simular abordagem"
        done=""
        submit={async (f) => {
          set(
            await request(client, {
              action: 'simulate',
              text: form(f, 'text'),
              objection: form(f, 'objection'),
              riemet: f.has('riemet'),
            }),
          );
        }}
      >
        <label className="block">
          Mensagem de teste
          <textarea name="text" required minLength={5} maxLength={4000} rows={4} className={field} />
        </label>
        <label className="block">
          Objeção
          <select className={field} name="objection">
            <option value="price">Preço</option>
            <option value="timing">Momento</option>
            <option value="trust">Confiança</option>
          </select>
        </label>
        <label className="block">
          <input type="checkbox" name="riemet" /> Consultar a Riemet com este texto fictício, sem dados
          pessoais. A prévia pode consumir créditos.
        </label>
      </Save>
      {result && (
        <div role="status" className="bg-soft p-4 space-y-2">
          <strong>Resposta simulada</strong>
          <p>{result.objection}</p>
          {result.flags.map((f) => (
            <p key={f}>{f}</p>
          ))}
          <small>Simulações não entram nos sinais de intenção.</small>
        </div>
      )}
    </div>
  );
}
function Lab({ client, campaign }: { client: string; campaign: string }) {
  const { data: s, status, reload } = useLoad<Study>(client, 'study&campaign=' + campaign);
  const [advanced, expand] = useState(false);
  const [tab, set] = useState('Meta');
  const [updated, show] = useState<Forecast>();
  const [alternate, compare] = useState(20);
  const [inputs, save] = useState<Record<string, number>>();
  if (status || !s) return status;
  const c = s.campaign;
  const saved = c.assumptions;
  const result = updated || (inputs ? null : s.forecast);
  const values =
    inputs ||
    Object.fromEntries(
      specs.map(([k, , d]) => [
        k,
        saved?.[k] != null ? saved[k] / (['maxAcquisition', 'effort'].includes(k) ? 100 : 1) : d,
      ]),
    );
  const otherCompanies =
    result && alternate >= 0.01 && alternate <= 100 ? Math.ceil((result.positive * 100) / alternate) : 0;
  const otherMessages = Math.ceil(otherCompanies * values.messages);
  const eligible = s.mx.reduce((n, r) => n + r.n, 0);
  return (
    <div className="text-sm mt-4 border-t border-rule pt-4 space-y-5">
      <div className="flex flex-wrap gap-5">
        {['Meta', 'Testar mensagem', 'Simulador'].map((t) => (
          <button
            className={
              tab === t ? 'text-ink font-semibold border-b-2 border-ink pb-1' : 'text-muted pb-1'
            }
            key={t}
            onClick={() => set(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === 'Meta' ? (
        <>
          <p className="text-copy">
            {s.ready} {s.ready === 1 ? 'caixa disponível' : 'caixas disponíveis'} · Capacidade restante de{' '}
            {s.available} mensagens · Até {s.newLeads} novos contatos hoje
            {!s.inside ? ' · Fora da janela de envio' : ''}
          </p>
          <p>
            {eligible} contatos elegíveis no cliente {s.mx.map((m) => ' · ' + m.mx_provider + ' ' + m.n)}{' '}
            {saved && (
              <strong>
                {' '}
                · {c.qualified} de {saved.target} reuniões qualificadas
              </strong>
            )}
          </p>
          <Save
            label="Calcular e salvar meta"
            done=""
            submit={async () => {
              const data = {
                ...values,
                maxAcquisition: Math.round(values.maxAcquisition * 100),
                effort: Math.round(values.effort * 100),
              };
              show(await request<Forecast>(client, { action: 'plan', campaign, values: data }));
              reload();
            }}
          >
            <button
              type="button"
              className={link}
              aria-expanded={advanced}
              onClick={() => expand(!advanced)}
            >
              {advanced ? 'Ocultar premissas' : 'Revisar premissas da simulação'}
            </button>
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4 items-end">
              {specs
                .filter(([k]) => advanced || k === 'target' || k === 'days')
                .map(([k, label]) => (
                  <label key={k}>
                    {label}
                    <input
                      required
                      className={field}
                      type="number"
                      min={
                        ['slots', 'maxAcquisition', 'close', 'effort'].includes(k)
                          ? 0
                          : label.includes('%')
                            ? 0.01
                            : 1
                      }
                      max={label.includes('%') ? 100 : undefined}
                      step={label.includes('%') || label.includes('R$') || k === 'messages' ? '.01' : 1}
                      value={Number.isNaN(values[k]) ? '' : values[k]}
                      onChange={(e) => {
                        save({ ...values, [k]: e.target.valueAsNumber });
                        show(undefined);
                      }}
                    />
                  </label>
                ))}
            </div>
          </Save>
          {result && (
            <div role="status" className="bg-soft space-y-2 p-4">
              <h3 className="font-semibold">
                {result.boxes} {result.boxes === 1 ? 'caixa' : 'caixas'} no cenário informado ·{' '}
                {result.messages.toLocaleString('pt-BR')} mensagens
              </h3>
              <p>
                {result.companies} empresas para gerar {result.positive} respostas positivas e{' '}
                {result.bookings} agendamentos.
              </p>
              <p>
                Capacidade estimada da campanha em {values.days} dias de envio · {s.perDay * values.days}{' '}
                mensagens. A divisão de caixas compartilhadas considera parcelas iguais entre campanhas
                ativas.
              </p>
              {result.messages > s.perDay * values.days && (
                <p>Faltam {result.messages - s.perDay * values.days} mensagens de capacidade.</p>
              )}
              {result.companies > Math.min(eligible, c.daily_max_leads * values.days) && (
                <p>A base ou o limite diário de novos contatos é insuficiente.</p>
              )}
              {!!result.slotGap && <p>Faltam {result.slotGap} horários do vendedor.</p>}
              <p>
                {result.ceiling == null
                  ? 'Informe uma taxa de fechamento observada para estimar o teto econômico.'
                  : 'Teto por reunião · ' + money(result.ceiling)}
              </p>
              <details className="pt-2">
                <summary className="cursor-pointer font-semibold">Comparar com a recuperação</summary>
                <label className="block max-w-xs mt-3">
                  Resposta positiva na retomada (%)
                  <input
                    type="number"
                    min=".01"
                    max="100"
                    step=".01"
                    className={field}
                    value={alternate || ''}
                    onChange={(e) => compare(e.target.valueAsNumber)}
                  />
                </label>
                {!!otherCompanies && (
                  <p className="mt-3">
                    Com as demais hipóteses iguais, a retomada exigiria {otherCompanies} empresas,{' '}
                    {otherMessages} mensagens e {Math.ceil(otherMessages / (values.days * values.daily))}{' '}
                    {Math.ceil(otherMessages / (values.days * values.daily)) === 1 ? 'caixa' : 'caixas'}.
                  </p>
                )}
              </details>
            </div>
          )}
        </>
      ) : tab === 'Simulador' ? (
        <Simulator client={client} />
      ) : (
        <>
          <p>
            Teste a primeira mensagem por empresa. Contatos com a mesma raiz confirmada recebem a mesma
            versão. A comparação considera reuniões qualificadas em 30 dias.
          </p>
          <div className={grid}>
            <div>
              <h3 className="font-semibold">A · Original</h3>
              <p className="whitespace-pre-wrap break-words">{c.original}</p>
            </div>
            {c.variant && (
              <div>
                <h3 className="font-semibold">B · Alternativa</h3>
                <p className="whitespace-pre-wrap break-words">{c.variant}</p>
              </div>
            )}
          </div>
          {!c.variant ? (
            <Save
              label="Iniciar teste"
              submit={async (f) => {
                await request(client, { action: 'experiment', campaign, variant: form(f, 'variant') });
                reload();
              }}
            >
              <label className="block">
                B · Corpo alternativo
                <textarea
                  name="variant"
                  required
                  minLength={10}
                  maxLength={5000}
                  rows={4}
                  className={field}
                />
              </label>
              <p>
                Salve a meta e pause a campanha antes de configurar o teste. A retomada da campanha libera
                os envios.
              </p>
            </Save>
          ) : (
            <>
              {['A', 'B'].map((a) => {
                const t = s.trial.find((t) => t.arm === a);
                return (
                  <p key={a}>
                    {a} · {t?.qualified || 0} qualificadas em {t?.complete || 0} empresas com janela
                    completa · {(t?.delivered || 0) - (t?.complete || 0)} em observação
                  </p>
                );
              })}
              {c.ended_at ? (
                <p>Teste encerrado.</p>
              ) : (
                <Save
                  label="Encerrar e voltar ao original"
                  submit={async () => {
                    await request(client, { action: 'stop', campaign });
                    reload();
                  }}
                />
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
export default function StudyPanel({ client, campaign }: { client: string; campaign: string }) {
  const [open, toggle] = useState(false);
  return (
    <div className="mt-4">
      <button className={link} aria-expanded={open} onClick={() => toggle(!open)}>
        {open ? 'Fechar planejamento' : 'Planejar meta e testar abordagem'}
      </button>
      {open && <Lab client={client} campaign={campaign} />}
    </div>
  );
}
