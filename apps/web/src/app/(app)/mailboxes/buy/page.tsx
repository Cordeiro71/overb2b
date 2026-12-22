'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Plus, X } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { send, useData } from '@/lib/data';
import { Nameservers, type Domain, type Infra } from '../Pending';
import { AddDomain } from './AddDomain';

const field = 'mt-1 block w-full border border-rule bg-white px-3 py-2 text-sm';
const PER_DOMAIN = 5;
const number = (n: number) => n.toLocaleString('pt-BR');
const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');

type Box = { first: string; last: string; username: string | null };
const address = (b: Box) => b.username ?? [slug(b.first), slug(b.last)].filter(Boolean).join('.');
const empty: Box = { first: '', last: '', username: null };

const statusText: Record<Domain['status'], string> = {
  active: 'Pronto',
  preparing: 'Configurando',
  waiting_dns: 'Falta trocar os servidores DNS',
  expired: 'Prazo do DNS acabou',
  failed: 'Não foi possível ativar',
};

export default function BuyPage() {
  const router = useRouter();
  const { clients, selectedClientId, canManage } = useClientScope();
  const { data, error: failed, reload } = useData<Infra>(canManage ? '/api/infra' : null, { every: 20_000 });
  const [picked, pick] = useState<string>();
  const [adding, add] = useState(false);
  const [boxes, change] = useState<Box[]>([empty]);
  const [client, choose] = useState(selectedClientId);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);

  if (!canManage)
    return (
      <div className="space-y-2 text-sm">
        <h1 className="page-title">Contratar caixas</h1>
        <p className="text-muted">Somente administradores contratam caixas.</p>
      </div>
    );
  if (!data)
    return failed ? (
      <button className="text-sm text-danger" onClick={reload}>
        {failed}
      </button>
    ) : (
      <div className="h-48 animate-pulse bg-line" />
    );

  const usable = data.domains.filter((d) => d.status !== 'failed');
  const domain = usable.find((d) => d.id === picked) ?? (usable.length === 1 ? usable[0] : undefined);
  const { used, limit } = data.plan.usage.mailboxes;
  const { domains } = data.plan.usage;
  const free = limit === null ? PER_DOMAIN : Math.max(0, limit - used);
  const room = Math.min(PER_DOMAIN - (domain?.used ?? 0), free);
  const total = boxes.length;
  const ready = boxes.every((b) => b.first.trim().length > 1 && b.last.trim().length > 1 && address(b));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!domain || busy) return;
    wait(true);
    fail('');
    try {
      await send('/api/infra/orders', 'POST', {
        domainId: domain.id,
        clientId: client || null,
        boxes: boxes.map((b) => ({ firstName: b.first, lastName: b.last, username: address(b) })),
      });
      await reload();
      router.push('/mailboxes');
    } catch (e) {
      fail((e as Error).message);
      await reload();
      wait(false);
    }
  }

  return (
    <div className="space-y-6 text-sm">
      <div>
        <Link href="/mailboxes" className="inline-flex items-center gap-1 text-accent">
          <ArrowLeft size={14} /> Caixas
        </Link>
        <h1 className="page-title mt-2">Contratar caixas</h1>
        <p className="text-muted">
          {limit === null
            ? `${number(used)} em uso. `
            : `Seu plano inclui ${number(limit)} ${limit === 1 ? 'caixa' : 'caixas'}, ${number(used)} em uso. `}
          A criação, o domínio e o aquecimento são configurados sozinhos.
        </p>
      </div>

      {!data.available ? (
        <p className="bg-soft p-5">A contratação ainda não está disponível. Fale com o suporte.</p>
      ) : free === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-soft p-5">
          <p>
            {limit
              ? 'Todas as caixas do seu plano estão em uso. Para contratar mais, mude de plano.'
              : 'Seu plano ainda não inclui caixas.'}
          </p>
          <a className="btn" href={data.plan.url} target="_blank" rel="noreferrer">
            Ver planos
          </a>
        </div>
      ) : (
        <>
          <section className="sheet space-y-4">
            <div>
              <h2>1. Domínio</h2>
              <p className="mt-1 text-copy">
                Use um domínio só para prospecção, parecido com o principal. O site e o e-mail que já usam
                o domínio escolhido param de funcionar.
              </p>
            </div>
            {usable.length > 0 && (
              <div role="radiogroup" aria-label="Domínio" className="space-y-2">
                {usable.map((d) => (
                  <label
                    key={d.id}
                    className={
                      'flex cursor-pointer flex-wrap items-center gap-3 border px-4 py-3 ' +
                      (domain?.id === d.id ? 'border-accent bg-soft' : 'border-line')
                    }
                  >
                    <input
                      type="radio"
                      name="domain"
                      checked={domain?.id === d.id}
                      disabled={d.used >= PER_DOMAIN}
                      onChange={() => {
                        pick(d.id);
                        change((b) => b.slice(0, Math.max(1, Math.min(PER_DOMAIN - d.used, free))));
                      }}
                    />
                    <span className="break-all font-semibold">{d.name}</span>
                    <span className="ml-auto text-muted">
                      {d.used >= PER_DOMAIN
                        ? 'Completo'
                        : `${statusText[d.status]} · ${d.used} de ${PER_DOMAIN} caixas`}
                    </span>
                  </label>
                ))}
              </div>
            )}
            {domain && ['waiting_dns', 'expired'].includes(domain.status) && (
              <div className="bg-soft p-4">
                <Nameservers domain={domain} changed={reload} />
              </div>
            )}
            {adding || !usable.length ? (
              <AddDomain
                canBuy={domains.limit === null || domains.limit > domains.used}
                operator={Boolean(data.cost)}
                cancel={usable.length ? () => add(false) : undefined}
                added={async (id) => {
                  await reload();
                  pick(id);
                  add(false);
                }}
              />
            ) : (
              <button type="button" className="btn secondary" onClick={() => add(true)}>
                <Plus size={15} /> Usar outro domínio
              </button>
            )}
          </section>

          {domain && room > 0 && (
            <form onSubmit={submit} className="space-y-6">
              <section className="sheet space-y-4">
                <h2>2. Caixas</h2>
                <div className="flex flex-wrap gap-x-6 gap-y-2">
                  <label className="flex items-center gap-2">
                    <input type="radio" checked readOnly /> Google
                  </label>
                  <label className="flex items-center gap-2 text-muted">
                    <input type="radio" disabled /> Microsoft, em breve
                  </label>
                </div>
                <div className="space-y-3">
                  {boxes.map((b, i) => {
                    const set = (patch: Partial<Box>) =>
                      change((list) => list.map((x, n) => (n === i ? { ...x, ...patch } : x)));
                    return (
                      <div
                        key={i}
                        className="grid items-end gap-3 border-b border-line pb-4 sm:grid-cols-[1fr_1fr_2fr_auto]"
                      >
                        <label>
                          Nome
                          <input
                            required
                            minLength={2}
                            maxLength={40}
                            className={field}
                            value={b.first}
                            onChange={(e) => set({ first: e.target.value })}
                            placeholder="Ana"
                          />
                        </label>
                        <label>
                          Sobrenome
                          <input
                            required
                            minLength={2}
                            maxLength={40}
                            className={field}
                            value={b.last}
                            onChange={(e) => set({ last: e.target.value })}
                            placeholder="Souza"
                          />
                        </label>
                        <label className="min-w-0">
                          Endereço
                          <span className="mt-1 flex items-center border border-rule bg-white">
                            <input
                              required
                              maxLength={40}
                              className="min-w-0 flex-1 px-3 py-2"
                              value={address(b)}
                              onChange={(e) =>
                                set({
                                  username: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''),
                                })
                              }
                              placeholder="ana.souza"
                            />
                            <span className="max-w-[60%] truncate pr-3 text-muted">@{domain.name}</span>
                          </span>
                        </label>
                        {boxes.length > 1 && (
                          <button
                            type="button"
                            aria-label={'Tirar a caixa ' + (i + 1)}
                            className="btn secondary"
                            onClick={() => change((list) => list.filter((_, n) => n !== i))}
                          >
                            <X size={15} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={boxes.length >= room}
                    onClick={() => change((list) => [...list, empty])}
                  >
                    <Plus size={15} /> Outra caixa
                  </button>
                  <label className="w-full sm:w-72">
                    Cliente
                    <select className={field} value={client} onChange={(e) => choose(e.target.value)}>
                      <option value="">Compartilhada entre clientes</option>
                      {clients.filter((c) => c.status === 'active').map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </section>

              <section className="sheet space-y-3">
                <h2>3. Confirmar</h2>
                <p>
                  <strong>
                    {total} {total === 1 ? 'caixa' : 'caixas'} Google em {domain.name}
                  </strong>
                  {data.cost
                    ? data.cost.mailbox !== null &&
                      `, ${number(total * data.cost.mailbox)} créditos por mês. Saldo de ${number(data.cost.balance ?? 0)}.`
                    : total === 1
                      ? ', incluída no seu plano.'
                      : ', incluídas no seu plano.'}
                </p>
                <p className="text-copy">
                  O aquecimento leva 14 dias. Depois, cada caixa envia até 15 e-mails por dia. Se você
                  cancelar, a vaga volta no fim do mês já pago.
                </p>
                {error && (
                  <p role="alert" className="text-danger">
                    {error}
                  </p>
                )}
                <button className="btn" disabled={busy || !ready}>
                  {busy ? 'Contratando…' : `Contratar ${total} ${total === 1 ? 'caixa' : 'caixas'}`}
                </button>
              </section>
            </form>
          )}
        </>
      )}
    </div>
  );
}
