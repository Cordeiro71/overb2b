'use client';

import { useState } from 'react';
import { RequestError, send, useData, useSettled } from '@/lib/data';

const field = 'mt-1 block w-full border border-rule bg-white px-3 py-2 text-sm';
type Mode = 'cloudflare' | 'nameservers' | 'buy';

export function AddDomain({
  canBuy,
  operator,
  added,
  cancel,
}: {
  canBuy: boolean;
  operator: boolean;
  added: (id: string) => Promise<void>;
  cancel?: () => void;
}) {
  const [mode, set] = useState<Mode>('cloudflare');
  const [name, rename] = useState('');
  const [error, fail] = useState('');
  const [insist, ask] = useState(false);
  const [busy, wait] = useState(false);
  const options: [Mode, string][] = [
    ['cloudflare', 'Meu domínio está na Cloudflare'],
    ['nameservers', 'Meu domínio está em outro lugar'],
  ];
  if (canBuy) options.push(['buy', 'Quero comprar um domínio']);

  async function save(body: object) {
    wait(true);
    fail('');
    try {
      const r = await send<{ id: string }>('/api/infra/domains', 'POST', body);
      await added(r.id);
    } catch (e) {
      fail((e as Error).message);
      // The domain already receives mail. The person may know that nobody uses it.
      ask(mode === 'nameservers' && e instanceof RequestError && /já recebe e-mails/.test(e.message));
      wait(false);
    }
  }

  return (
    <div className="space-y-4 border border-line p-4">
      <div role="radiogroup" aria-label="Onde está o domínio" className="flex flex-wrap gap-x-6 gap-y-2">
        {options.map(([value, label]) => (
          <label key={value} className="flex items-center gap-2">
            <input
              type="radio"
              name="mode"
              checked={mode === value}
              onChange={() => {
                set(value);
                fail('');
                ask(false);
              }}
            />
            {label}
          </label>
        ))}
      </div>
      {mode === 'buy' ? (
        <BuyDomain operator={operator} busy={busy} save={(body) => save({ mode, ...body })} />
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const token = String(new FormData(e.currentTarget).get('token') || '');
            void save(
              mode === 'cloudflare' ? { mode, name, token } : { mode, name, replaceMail: insist },
            );
          }}
        >
          <label className="block">
            Domínio
            <input
              required
              className={field}
              value={name}
              onChange={(e) => {
                rename(e.target.value);
                ask(false);
              }}
              placeholder="suaempresa-contato.com.br"
              autoCapitalize="none"
              spellCheck={false}
            />
          </label>
          {mode === 'cloudflare' && (
            <>
              <label className="block">
                Token da Cloudflare
                <input
                  required
                  name="token"
                  type="password"
                  autoComplete="off"
                  minLength={20}
                  className={field}
                />
              </label>
              <p className="text-copy">
                Em{' '}
                <a
                  className="text-accent underline"
                  href="https://dash.cloudflare.com/profile/api-tokens"
                  target="_blank"
                  rel="noreferrer"
                >
                  Cloudflare › API Tokens
                </a>
                , crie um token com o modelo <strong>Edit zone DNS</strong>, adicione a permissão{' '}
                <strong>Zone · Zone · Read</strong> e escolha só este domínio. O token vai para o parceiro
                que configura as caixas e não fica guardado no OverB2B.
              </p>
            </>
          )}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button className="btn" disabled={busy}>
              {busy ? 'Conferindo…' : insist ? 'Usar mesmo assim' : 'Adicionar domínio'}
            </button>
            {cancel && (
              <button type="button" className="btn secondary" onClick={cancel}>
                Voltar
              </button>
            )}
          </div>
        </form>
      )}
      {mode === 'buy' && error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {mode === 'buy' && cancel && (
        <button type="button" className="btn secondary" onClick={cancel}>
          Voltar
        </button>
      )}
    </div>
  );
}

const holder = [
  ['first_name', 'Nome', 'given-name'],
  ['last_name', 'Sobrenome', 'family-name'],
  ['email', 'E-mail', 'email'],
  ['phone', 'Telefone com DDD', 'tel'],
  ['organization', 'Empresa (opcional)', 'organization'],
  ['address_line1', 'Endereço e número', 'address-line1'],
  ['city', 'Cidade', 'address-level2'],
  ['state', 'Estado', 'address-level1'],
  ['postal_code', 'CEP', 'postal-code'],
] as const;

function BuyDomain({
  operator,
  busy,
  save,
}: {
  operator: boolean;
  busy: boolean;
  save: (body: { name: string; contact: Record<string, string> }) => Promise<void>;
}) {
  const [term, type] = useState('');
  const [chosen, choose] = useState('');
  const settled = useSettled(term.trim(), 600);
  const url = settled.length > 2 ? '/api/infra/domains/search?q=' + encodeURIComponent(settled) : null;
  const { data, error } = useData<{ domains: { name: string; price: number }[] }>(url);
  return (
    <div className="space-y-4">
      <label className="block">
        Nome da empresa ou domínio
        <input
          className={field}
          value={term}
          onChange={(e) => {
            type(e.target.value);
            choose('');
          }}
          placeholder="suaempresa"
        />
      </label>
      {url && !data && !error && <p className="text-muted">Procurando…</p>}
      {error && <p className="text-danger">{error}</p>}
      {data && !data.domains.length && <p className="text-muted">Nada disponível. Tente outro nome.</p>}
      {data && data.domains.length > 0 && (
        <div role="radiogroup" aria-label="Domínios disponíveis" className="grid gap-2 sm:grid-cols-2">
          {data.domains.map((d) => (
            <label
              key={d.name}
              className={
                'flex cursor-pointer items-center gap-2 border px-3 py-2 ' +
                (chosen === d.name ? 'border-accent bg-soft' : 'border-line')
              }
            >
              <input
                type="radio"
                name="offer"
                checked={chosen === d.name}
                onChange={() => choose(d.name)}
              />
              <span className="min-w-0 break-all">{d.name}</span>
              {operator && (
                <span className="ml-auto whitespace-nowrap text-muted">
                  {d.price.toLocaleString('pt-BR')} créditos/ano
                </span>
              )}
            </label>
          ))}
        </div>
      )}
      {chosen && (
        <form
          className="space-y-4 border-t border-line pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            const contact: Record<string, string> = { country: 'BR' };
            new FormData(e.currentTarget).forEach((v, k) => {
              if (String(v).trim()) contact[k] = String(v).trim();
            });
            void save({ name: chosen, contact });
          }}
        >
          <p className="text-copy">
            Todo domínio precisa de um titular real. Estes dados vão para o registro e não ficam guardados
            aqui.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {holder.map(([key, label, complete]) => (
              <label key={key}>
                {label}
                <input
                  name={key}
                  type={key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text'}
                  autoComplete={complete}
                  required={key !== 'organization'}
                  className={field}
                />
              </label>
            ))}
          </div>
          <button className="btn" disabled={busy}>
            {busy ? 'Registrando…' : 'Comprar ' + chosen}
          </button>
        </form>
      )}
    </div>
  );
}
