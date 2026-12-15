'use client';
import { useState, useEffect, type ReactNode } from 'react';
import { useClientScope } from '../ClientContext';
import { Modal } from '../ui';

export const field = 'mt-1 block w-full border border-rule px-3 py-2 text-sm font-normal';
export const link = 'text-accent text-sm font-medium hover:underline';
export const grid = 'grid gap-4 sm:grid-cols-2 items-end';
export const money = (cents: number | string) =>
  (Number(cents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const date = (s: string) =>
  new Date(s).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
export const form = (f: FormData, key: string) => String(f.get(key) || '').trim();
export const cents = (f: FormData, key: string) => Math.round(Number(form(f, key)) * 100);
export async function request<T>(
  client: string,
  data?: object,
  view = '',
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(
    '/api/commercial?client=' + client + '&view=' + view,
    data
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
      : { signal },
  );
  if (!res.ok)
    throw Error(
      res.status >= 500 ? 'Falha ao consultar os dados. Tente novamente.' : (await res.json()).error,
    );
  return res.json();
}
export function useLoad<T>(client: string, view = '') {
  const [data, set] = useState<T>();
  const [error, fail] = useState('');
  const [version, bump] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    fail('');
    request<T>(client, undefined, view, c.signal)
      .then((r) => {
        if (!c.signal.aborted) set(r);
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(e.message);
      });
    return () => c.abort();
  }, [client, view, version]);
  const reload = () => bump((v) => v + 1);
  return {
    data,
    reload,
    status: error ? (
      <button className="text-danger text-sm py-5" onClick={reload}>
        {error} Atualizar
      </button>
    ) : !data ? (
      <p role="status" className="text-sm text-muted py-6">
        Carregando…
      </p>
    ) : null,
  };
}
export function Save({
  submit,
  children,
  label,
  done = 'Salvo.',
}: {
  submit: (f: FormData) => Promise<unknown>;
  children?: ReactNode;
  label: string;
  done?: string;
}) {
  const [busy, pending] = useState(false);
  const [result, set] = useState('');
  return (
    <form
      className="space-y-4 text-sm"
      onChange={() => set('')}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        pending(true);
        set('');
        try {
          await submit(new FormData(e.currentTarget));
          set(done);
        } catch (e) {
          set((e as Error).message);
        } finally {
          pending(false);
        }
      }}
    >
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        {children}
      </fieldset>
      <div className="flex flex-wrap gap-3 items-center">
        <button disabled={busy} className="btn">
          {busy ? 'Processando…' : label}
        </button>
        {result && (
          <span role="status" className={result === done ? 'text-accent' : 'text-danger'}>
            {result}
          </span>
        )}
      </div>
    </form>
  );
}
export function ChooseClient() {
  const { clients, setSelectedClientId } = useClientScope();
  return (
    <label className="block max-w-sm py-6 text-sm">
      Selecione um cliente para consultar dados comerciais
      <select className={field} defaultValue="" onChange={(e) => setSelectedClientId(e.target.value)}>
        <option disabled value="">
          Escolher cliente
        </option>
        {clients
          .filter((c) => c.status === 'active')
          .map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
      </select>
    </label>
  );
}
export function Evaluate({ client, thread, item }: { client: string; thread: string; item: string }) {
  const [msg, set] = useState('');
  async function save(useful: boolean) {
    try {
      await request(client, { action: 'useful', key: item, thread, useful });
      set(useful ? 'Avaliada como útil.' : 'Avaliada como inadequada.');
    } catch (e) {
      set((e as Error).message);
    }
  }
  return (
    <div className="flex flex-wrap gap-3 text-xs py-2">
      <span role="status">{msg || 'Esta sugestão foi útil?'}</span>
      {['Sim', 'Não'].map((v, i) => (
        <button key={v} className="underline" onClick={() => save(!i)}>
          {v}
        </button>
      ))}
    </div>
  );
}
const kinds = {
  proposal: 'Proposta enviada',
  qualified: 'Reunião qualificada',
  won: 'Venda concluída',
  lost: 'Negócio perdido',
  positive: 'Resposta positiva',
  proposal_request: 'Pedido de proposta',
  interest: 'Interesse expresso',
  expansion: 'Expansão',
  hiring: 'Contratação',
  data: 'Aquisição de dados',
  media: 'Gasto de mídia',
  verification: 'Verificação',
  review_cost: 'Custo de revisão',
};
export const names: Record<string, string> = {
  ...kinds,
  revoked: 'Contato revogado',
  change: 'Alteração no site',
  callback: 'Retorno combinado',
};
export function Outcome({
  client,
  company,
  thread,
  booking,
  refresh,
}: {
  client: string;
  company?: string;
  thread?: string;
  booking?: string;
  refresh?: () => void;
}) {
  const [key, open] = useState('');
  const [kind, set] = useState('proposal');
  const [openedAt, recordTime] = useState('');
  const [notice, say] = useState(false);
  return (
    <>
      <button
        type="button"
        className={link}
        onClick={() => {
          say(false);
          set('proposal');
          recordTime(
            new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16),
          );
          open(crypto.randomUUID());
        }}
      >
        {notice ? 'Registro salvo · Adicionar outro' : company ? 'Registrar fato' : 'Registrar resultado'}
      </button>
      {key && (
        <Modal open title={company ? 'Registrar fato' : 'Registrar resultado'} onClose={() => open('')}>
          <Save
            label="Salvar registro"
            submit={async (f) => {
              await request(client, {
                action: 'event',
                company,
                thread,
                key,
                kind,
                evidence: form(f, 'evidence'),
                cost: cents(f, 'cost'),
                value: cents(f, 'value'),
                at: (form(f, 'at') === openedAt && !(booking && kind === 'qualified')
                  ? new Date()
                  : new Date(form(f, 'at'))
                ).toISOString(),
                confirmed: f.has('confirmed'),
              });
              open('');
              say(true);
              refresh?.();
            }}
          >
            <div className={grid}>
              <label>
                Evento
                <select className={field} value={kind} onChange={(e) => set(e.target.value)}>
                  {Object.entries(kinds).map(([v, n]) => (
                    <option value={v} key={v}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {booking && kind === 'qualified' ? 'Horário da reunião' : 'Data e hora'} ·{' '}
                {Intl.DateTimeFormat().resolvedOptions().timeZone}
                <input
                  type="datetime-local"
                  name="at"
                  className={field}
                  key={kind === 'qualified' && booking ? 'scheduled' : 'manual'}
                  defaultValue={
                    kind === 'qualified' && booking
                      ? new Date(Date.parse(booking) - new Date(booking).getTimezoneOffset() * 60000)
                          .toISOString()
                          .slice(0, 16)
                      : openedAt
                  }
                  required
                />
              </label>
            </div>
            <label className="block">
              {kind === 'qualified' ? 'Próximo passo' : 'Evidência ou referência'}
              <input className={field} required name="evidence" maxLength={240} />
            </label>
            {kind === 'qualified' && (
              <label className="block">
                <input type="checkbox" name="confirmed" required /> Presença e necessidade confirmadas
              </label>
            )}
            <div className={grid}>
              <label>
                Custo adicional (R$)
                <input name="cost" type="number" step=".01" min={0} defaultValue="0" className={field} />
              </label>
              {kind === 'won' && (
                <label>
                  Valor da venda (R$)
                  <input required name="value" type="number" step=".01" min=".01" className={field} />
                </label>
              )}
            </div>
          </Save>
        </Modal>
      )}
    </>
  );
}
