'use client';
import { useState, useEffect } from 'react';
import { field, form, Save, link } from './common';
type Connection = { id: string; label: string };
type Origin = { id: string; name: string };
type Listing = { choices: Origin[] | null; connections: Connection[] };
export default function Connections({
  client,
  destination,
  initial,
}: {
  client: string;
  destination: string;
  initial: string;
}) {
  const [provider, pick] = useState(() =>
    ['leadcore', 'overdata'].includes(initial) ? initial : 'overintel',
  );
  return (
    <section className="space-y-4">
      <label className="block max-w-sm">
        Origem
        <select value={provider} className={field} onChange={(e) => pick(e.target.value)}>
          <option value="overintel">OverIntel · ficha da empresa</option>
          <option value="leadcore">LeadCore · contatos</option>
          <option value="overdata">OverData · resumo de mídia</option>
        </select>
      </label>
      <Reader key={provider} provider={provider} client={client} destination={destination} />
    </section>
  );
}
function Reader({
  client,
  destination,
  provider,
}: {
  client: string;
  destination: string;
  provider: string;
}) {
  const [data, set] = useState<Listing>();
  const [error, fail] = useState('');
  const [result, show] = useState<unknown>();
  const [tenant, select] = useState('');
  async function call<T>(action: string, details: object = {}): Promise<T> {
    const res = await fetch('/api/commercial/connect/' + provider, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, client, ...details }),
    });
    const body = await res.json();
    if (!res.ok) throw Error(body.error);
    return body;
  }
  async function load() {
    try {
      const list = await call<Listing>('list');
      set(list);
      select(list.choices?.[0]?.id || '');
      fail('');
    } catch (e) {
      fail((e as Error).message);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  if (error)
    return (
      <p>
        {error}{' '}
        <button className={link} onClick={load}>
          Verificar novamente
        </button>
      </p>
    );
  if (!data) return <p>Conferindo acesso…</p>;
  return (
    <div className="space-y-4">
      <p>
        Destino · <strong>{destination}</strong>. Consulta pontual para pesquisa comercial. Sem gravação
        na origem ou sincronização automática.
      </p>
      {data.choices?.length ? (
        <Save
          label="Confirmar leitura"
          submit={async (f) => {
            await call('confirm', { tenant, name: form(f, 'name'), destination });
            await load();
          }}
        >
          <label className="block">
            Espaço de origem
            <select className={field} value={tenant} onChange={(e) => select(e.target.value)}>
              {data.choices.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Digite o nome exato da origem
            <input required name="name" className={field} />
          </label>
        </Save>
      ) : (
        <Save
          label="Conectar com OverRoi ID"
          done=""
          submit={async () => {
            const { url } = await call<{ url: string }>('begin');
            window.location.assign(url);
          }}
        >
          {data.choices && <p>Nenhum espaço autorizado.</p>}
        </Save>
      )}
      {data.connections.map((c) => (
        <div key={c.id} className="space-y-3 border-t border-line pt-4">
          <div className="flex justify-between">
            <strong>{c.label}</strong>
            <button
              className={link}
              onClick={async () => {
                try {
                  await call('disconnect', { id: c.id });
                  show(undefined);
                  await load();
                } catch (e) {
                  fail((e as Error).message);
                }
              }}
            >
              Desconectar
            </button>
          </div>
          <Save
            label="Consultar"
            done=""
            submit={async (f) => {
              show(undefined);
              const r = await call<{ result: unknown }>('read', { id: c.id, q: form(f, 'q') });
              show(r.result);
            }}
          >
            {provider !== 'overdata' && (
              <label className="block">
                Pesquisar na origem
                <input required minLength={2} name="q" className={field} />
              </label>
            )}
          </Save>
        </div>
      ))}
      {result !== undefined && (
        <div className="max-h-80 overflow-auto border-t border-line py-3">
          <Facts data={result} />
        </div>
      )}
    </div>
  );
}
function Facts({ data }: { data: unknown }) {
  if (data == null) return <span>Sem dados</span>;
  if (typeof data !== 'object') return <span className="break-words">{String(data)}</span>;
  const entries = Object.entries(data).filter(([k, v]) => v != null && !/^(id|tenant_id|.*_id)$/.test(k));
  return (
    <dl className="divide-y divide-line">
      {entries.length
        ? entries.slice(0, 30).map(([k, v]) => (
            <div key={k} className="py-2">
              <dt className="text-xs text-muted">
                {isNaN(+k) ? k.replaceAll('_', ' ') : 'Resultado ' + (+k + 1)}
              </dt>
              <dd className="ml-2">
                <Facts data={v} />
              </dd>
            </div>
          ))
        : 'Sem resultados'}
    </dl>
  );
}
