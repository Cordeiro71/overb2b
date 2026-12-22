'use client';

import { useState } from 'react';
import { send, useData } from '@/lib/data';

export type Domain = {
  id: string;
  name: string;
  source: string;
  status: 'waiting_dns' | 'preparing' | 'active' | 'expired' | 'failed';
  nameservers: string[];
  used: number;
};
type Usage = { used: number; limit: number | null };
export type Infra = {
  available: boolean;
  plan: {
    state: string;
    name: string | null;
    url: string;
    usage: Record<'mailboxes' | 'validations' | 'users' | 'domains', Usage>;
  };
  domains: Domain[];
  orders: Array<{
    id: string;
    email: string;
    status: 'queued' | 'creating' | 'failed';
    message: string | null;
    domain_status: Domain['status'];
  }>;
  cost: { mailbox: number | null; balance: number | null } | null;
};

/** The only manual step, and only when the domain is not in Cloudflare. */
export function Nameservers({ domain, changed }: { domain: Domain; changed: () => void }) {
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  if (domain.status === 'expired')
    return (
      <div className="space-y-2">
        <p>
          O prazo para trocar os servidores DNS de <strong>{domain.name}</strong> acabou. Gere novos e
          troque de novo no site do domínio.
        </p>
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={async () => {
            wait(true);
            fail('');
            await send('/api/infra/domains', 'POST', { mode: 'renew', id: domain.id }).catch((e: Error) =>
              fail(e.message),
            );
            wait(false);
            changed();
          }}
        >
          Gerar novos servidores
        </button>
        {error && <p className="text-danger">{error}</p>}
      </div>
    );
  return (
    <div className="space-y-2">
      <p>
        No site onde você comprou <strong>{domain.name}</strong>, troque os servidores DNS (nameservers)
        por estes:
      </p>
      <ul className="select-all border border-rule bg-white px-3 py-2 font-mono text-xs leading-6">
        {domain.nameservers.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <p className="text-muted">
        Faça a troca em até 24 horas. Depois disso, o app confere sozinho e continua a preparação.
      </p>
    </div>
  );
}

const steps = { queued: 'Na fila', creating: 'Criando', failed: 'Não criada' };

/** Mailboxes on the way. They leave this list when they show up in the table. */
export function Pending({ changed }: { changed: () => void }) {
  const { data, reload } = useData<Infra>('/api/infra', { every: 30_000 });
  const [error, fail] = useState('');
  const waiting = data?.domains.filter((d) => ['waiting_dns', 'expired'].includes(d.status)) ?? [];
  if (!data || (!data.orders.length && !waiting.length)) return null;
  return (
    <section className="space-y-4 border border-line bg-white p-5 text-sm">
      <h2 className="section-title">Em preparação</h2>
      {waiting.map((d) => (
        <div key={d.id} className="bg-soft p-4">
          <Nameservers domain={d} changed={reload} />
          {!d.used && (
            <button
              type="button"
              className="mt-3 text-xs text-danger"
              onClick={async () => {
                if (!confirm('Remover ' + d.name + ' da preparação?')) return;
                fail('');
                await send('/api/infra/domains?id=' + d.id, 'DELETE').catch((e: Error) => fail(e.message));
                await reload();
              }}
            >
              Remover domínio
            </button>
          )}
        </div>
      ))}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {data.orders.length > 0 && (
        <ul className="divide-y divide-line">
          {data.orders.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 break-words">
                <p className="font-semibold">{o.email}</p>
                <p className={'text-xs ' + (o.status === 'failed' ? 'text-danger' : 'text-muted')}>
                  {o.message ||
                    (o.domain_status === 'active'
                      ? 'Na fila de criação.'
                      : 'Começa quando o domínio estiver pronto.')}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span>{steps[o.status]}</span>
                {o.status === 'queued' && (
                  <button
                    className="btn secondary"
                    onClick={async () => {
                      fail('');
                      await send('/api/infra/orders?id=' + o.id, 'DELETE').catch((e: Error) =>
                        fail(e.message),
                      );
                      await reload();
                      changed();
                    }}
                  >
                    Desistir
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
