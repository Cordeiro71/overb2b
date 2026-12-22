'use client';
import { useClientScope } from '@/components/ClientContext';
import { useState, useMemo } from 'react';
import Link from 'next/link';
import { ClientNav } from '@/components/SectionNav';
import { Market } from '@/components/commercial/Radar';
import { EventsFile } from '@/components/commercial/Results';
import { ChooseClient, Save, field } from '@/components/commercial/common';
import { readCsv } from '@/lib/read-csv';
import HistoryImport from '../dashboard/HistoryImport';

const columns = ['email', 'first_name', 'last_name', 'company', 'role', 'cnpj', 'website', 'phone'];
function Contacts({ csv, client, done }: { csv: string; client: string; done: () => void }) {
  const header = csv.split(/\r?\n/, 1)[0];
  const delimiter = header.includes(';') ? ';' : ',';
  const names = header.split(delimiter).map((h) => h.trim().replace(/^"|"$/g, ''));
  const storage = 'contacts:' + client + JSON.stringify(names);
  const [fields, assign] = useState<string[]>(() => {
    try {
      const previous = JSON.parse(localStorage.getItem(storage) || 'null');
      if (Array.isArray(previous) && previous.length === names.length) return previous;
    } catch {}
    return names.map(() => '');
  });
  const mapped = useMemo(
    () =>
      fields.some(Boolean)
        ? fields.map((v, i) => v || header.split(delimiter)[i]).join(delimiter) + csv.slice(header.length)
        : csv,
    [csv, fields, delimiter, header],
  );
  const [counts, set] = useState<{ count: number; known: number; suppressed: number; skipped: number }>();
  return (
    <Save
      done=""
      label={counts ? 'Confirmar importação' : 'Conferir contatos'}
      submit={async () => {
        const used = fields.map((f, i) => (f || names[i]).toLowerCase());
        if (used.some((f, i) => columns.includes(f) && used.indexOf(f) !== i))
          throw Error('Confira as colunas repetidas antes de continuar.');
        const response = await fetch('/api/leads/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId: client, csvText: mapped, preview: !counts }),
        });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || 'Confira o formato do CSV.');
        if (counts) {
          try {
            localStorage.setItem(storage, JSON.stringify(fields));
          } catch {}
          done();
        } else if (!data.count) throw Error('Nenhum contato disponível. Confira os bloqueios.');
        else set(data);
      }}
    >
      {!counts && (
        <details>
          <summary className="cursor-pointer">Ajustar colunas</summary>
          {names.map((name, i) => (
            <label key={i} className="grid grid-cols-2 items-center gap-3 break-words">
              {name}
              <select
                className={field}
                value={fields[i]}
                onChange={(e) => assign(fields.map((v, k) => (i === k ? e.target.value : v)))}
              >
                <option value="">Usar cabeçalho</option>
                {columns.map((c, k) => (
                  <option key={c} value={c} disabled={fields.includes(c) && fields[i] !== c}>
                    {['E-mail', 'Nome', 'Sobrenome', 'Empresa', 'Cargo', 'CNPJ', 'Site', 'Telefone'][k]}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </details>
      )}
      {counts && (
        <>
          <p>
            {counts.count - counts.known} novos · {counts.known} atualizações · {counts.suppressed}{' '}
            bloqueados · {counts.skipped} inválidos ou repetidos
          </p>
          <p>Contatos já validados podem entrar em fluxos ativos deste cliente.</p>
        </>
      )}
    </Save>
  );
}
function Importer({ id, name }: { id: string; name: string }) {
  const { canManage } = useClientScope();
  const [file, choose] = useState<File>();
  const [type, set] = useState('');
  const [csv, text] = useState('');
  const [error, warn] = useState('');
  const [history, show] = useState(false);
  const [success, finish] = useState('');
  const [version, bump] = useState(0);
  function pick(raw: string, f?: File) {
    choose(f);
    text(raw);
    warn('');
    finish('');
    bump((n) => n + 1);
    const header = raw
      .split(/\r?\n/, 1)[0]
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f"]/g, '')
      .split(/[;,]/)
      .map((x) => x.trim());
    const has = (s: string) => header.includes(s);
    const types = [
      has('direcao') || has('mensagem') ? 'history' : '',
      has('tipo') && has('cnpj') ? 'events' : '',
      header.some((x) => ['email', 'e-mail', 'work_email', 'email_corporativo'].includes(x)) &&
      !has('direcao') &&
      !has('mensagem')
        ? 'contacts'
        : '',
    ].filter(Boolean);
    if (!types.length && has('cnpj') && has('empresa')) types.push('market');
    set(types.length === 1 ? types[0] : '');
  }
  function done() {
    pick('');
    finish(type);
  }
  const supplied = file || new File([csv], 'dados.csv', { type: 'text/csv' });
  return (
    <div className="space-y-5 text-sm">
      <div className="flex flex-wrap items-center gap-4 justify-between">
        <h2 className="section-title">{name}</h2>
        {canManage && (
          <button className="btn secondary" onClick={() => show(true)}>
            Histórico de 90 dias
          </button>
        )}
      </div>
      <label className="block">
        Arquivo CSV
        <input
          type="file"
          accept=".csv"
          className="block w-full mt-2"
          onChange={async (e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            pick('');
            if (f) {
              if (f.size > 2000000) return warn('O limite é de 2 MB.');
              pick(await readCsv(f), f);
            }
          }}
        />
      </label>
      {!file && (
        <details>
          <summary className="cursor-pointer">Colar dados ou baixar modelos</summary>
          <textarea
            className={field}
            rows={5}
            aria-label="Conteúdo do CSV"
            value={csv}
            onChange={(e) => pick(e.target.value)}
          />
          <div className="flex flex-wrap gap-4">
            {Object.entries({
              contatos: 'email,first_name,last_name,company,role,cnpj',
              empresas: 'cnpj;empresa;setor;uf;porte;abertura',
              resultados: 'id;cnpj;tipo;data;centavos;referencia',
              historico: 'email;data;direcao;assunto;mensagem',
            }).map(([n, h]) => (
              <a
                key={n}
                className="underline"
                download={n + '.csv'}
                href={'data:text/csv;charset=utf-8,' + encodeURIComponent(h + '\r\n')}
              >
                {n}.csv
              </a>
            ))}
          </div>
        </details>
      )}
      {error && <p role="alert">{error}</p>}
      {success && (
        <p role="status">
          Importação concluída.{' '}
          <Link
            className="underline"
            href={success === 'contacts' ? '/leads' : success === 'market' ? '/companies' : '/results'}
          >
            Ver dados
          </Link>
        </p>
      )}
      {csv && (
        <>
          <label className="block">
            Tipo de dados
            <select className={field} value={type} onChange={(e) => set(e.target.value)}>
              <option value="">Escolha o tipo de arquivo</option>
              <option value="contacts">Contatos</option>
              <option value="market">Empresas</option>
              <option value="history">Conversas</option>
              <option value="events">Resultados</option>
            </select>
          </label>
          <p className="text-copy">
            Destino · {name} · {file?.name || 'CSV colado'}
          </p>
          <pre className="overflow-auto bg-soft p-3 text-xs">{csv.split(/\r?\n/, 4).join('\n')}</pre>
          <div key={version}>
            {!canManage && type && type !== 'contacts' ? (
              <p>Só administradores importam empresas, conversas e resultados.</p>
            ) : type === 'market' ? (
              <Market client={id} file={supplied} finish={done} />
            ) : type === 'events' ? (
              <EventsFile client={id} file={supplied} refresh={done} />
            ) : type === 'contacts' ? (
              <Contacts client={id} csv={csv} done={done} />
            ) : type === 'history' ? (
              <button className="btn" onClick={() => show(true)}>
                Conferir histórico
              </button>
            ) : null}
          </div>
        </>
      )}
      {history && (
        <HistoryImport
          client={id}
          suppliedFile={type === 'history' ? supplied : undefined}
          close={() => show(false)}
          refresh={() => {}}
        />
      )}
    </div>
  );
}
export default function Page() {
  const { selectedClientId: id, clients } = useClientScope();
  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="page-title">Importações</h1>
      <ClientNav />
      {id ? (
        <Importer key={id} id={id} name={clients.find((c) => c.id === id)?.name || ''} />
      ) : (
        <ChooseClient />
      )}
    </div>
  );
}
