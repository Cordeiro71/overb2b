'use client';

import { useState } from 'react';
import { useData } from '@/lib/data';

type Usage = { used: number; limit: number | null };
type Summary = {
  state: 'active' | 'none' | 'unlinked' | 'unavailable';
  name: string | null;
  url: string;
  usage: Record<'mailboxes' | 'validations' | 'users' | 'domains', Usage>;
};
const number = (n: number) => n.toLocaleString('pt-BR');

/** The plan lives in OverRoi ID. This shows what it includes and how much was used. */
export function PlanSection() {
  const [address, set] = useState('/api/plan');
  const { data, error } = useData<Summary>(address);
  const rows: [string, Usage | undefined][] = [
    ['Caixas de e-mail', data?.usage.mailboxes],
    ['Validações neste ciclo', data?.usage.validations],
    ['Usuários', data?.usage.users],
  ];
  if (data?.usage.domains.limit !== 0) rows.push(['Domínios comprados', data?.usage.domains]);
  return (
    <section id="plano" className="sheet space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-ink">Plano</h2>
          <p className="mt-1 text-copy">
            {error
              ? error
              : !data
                ? 'Consultando…'
                : data.state === 'unlinked'
                  ? 'Vincule a conta ao OverRoi ID, logo abaixo, para usar o seu plano.'
                  : data.state === 'unavailable'
                    ? 'O OverRoi ID não respondeu agora.'
                    : data.state === 'none'
                      ? 'Sem plano ativo. Os envios e a IA começam quando você assinar.'
                      : data.name || 'Ativo'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn secondary" onClick={() => set('/api/plan?fresh=' + Date.now())}>
            Atualizar
          </button>
          {data && (
            <a className="btn" href={data.url} target="_blank" rel="noreferrer">
              Ver planos
            </a>
          )}
        </div>
      </div>
      {data && data.state !== 'unlinked' && (
        <dl className="grid gap-5 bg-soft p-5 sm:grid-cols-2 lg:grid-cols-4">
          {rows.map(([label, u]) => (
            <div key={label}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="mt-1 font-semibold tabular-nums">
                {u &&
                  (u.limit === null
                    ? `${number(u.used)}, sem limite`
                    : `${number(u.used)} de ${number(u.limit)}`)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
