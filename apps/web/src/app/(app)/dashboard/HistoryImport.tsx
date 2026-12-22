'use client';
import { useCallback, useEffect, useState } from 'react';
import { Modal } from '@/components/ui';
import { readCsv } from '@/lib/read-csv';

type Box = { recovery_paused: boolean; id: string; name: string; client_id: string; email: string };
type Job = Box & {
  mailbox_id: string;
  source: string;
  status: string;
  scanned: number;
  processed: number;
  skipped: number;
  contacts: number;
  blocked: number;
  sent_covered: boolean;
  error: string;
  created_at: string;
  since_at: string;
  until_at: string;
};
const columns = ['email', 'data', 'direcao', 'assunto', 'mensagem'];
const endpoint = '/api/today/imports';
const date = (value: string) =>
  new Date(value).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const field = 'block mt-2 w-full border border-rule p-2';
export default function HistoryImport({
  client,
  close,
  refresh,
  suppliedFile,
}: {
  suppliedFile?: File;
  client: string;
  close: () => void;
  refresh: () => void;
}) {
  const [data, setData] = useState<{ boxes: Box[]; jobs: Job[] }>();
  const [selected, select] = useState('');
  const [source, setSource] = useState(suppliedFile ? 'csv' : 'imap');
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState('');
  const [error, setError] = useState('');
  const [days, setDays] = useState(90);
  const [file, setFile] = useState<File>();
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<number[]>([]);
  async function pick(input?: File) {
    setFile(undefined);
    setError('');
    if (!input) return;
    if (input.size > 1000000) {
      setError('Selecione um CSV de até 1 MB.');
      return;
    }
    const line = (await readCsv(input)).split(/[\r\n]/, 1)[0];
    const names = line.split(line.includes(';') ? ';' : ',').map((n) => n.trim().replace(/^"|"$/g, ''));
    if (names.length < 5 || names.length > 100) {
      setError('Selecione um arquivo com 5 a 100 colunas.');
      return;
    }
    setHeaders(names);
    const keys = names.map((n) =>
      n
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, ''),
    );
    let indices = columns.map((c) => keys.indexOf(c));
    try {
      const saved = JSON.parse(
        localStorage.getItem('history:' + client + JSON.stringify(names)) || 'null',
      );
      if (Array.isArray(saved) && saved.length === columns.length) indices = saved;
    } catch {}
    setMapping(indices);
    setFile(input);
  }
  useEffect(() => {
    if (suppliedFile) void pick(suppliedFile);
  }, [suppliedFile]);
  const [includeSent, setIncludeSent] = useState(true);
  const load = useCallback(async () => {
    try {
      const res = await fetch(endpoint + '?clientId=' + client);
      if (!res.ok) throw Error();
      setData(await res.json());
    } catch {
      setError('Não foi possível carregar as importações. Reabra esta janela.');
    }
  }, [client]);
  useEffect(() => {
    void load();
  }, [load]);
  const box = data?.boxes.find((b) => b.id === selected) || data?.boxes[0];
  const jobs = data?.jobs.filter((j) => j.mailbox_id === box?.id) || [];
  const current = jobs.find((j) => j.status !== 'applied');
  const polling = current?.status === 'queued' || current?.status === 'reading';
  useEffect(() => {
    if (!polling || busy) return;
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [polling, load, busy]);

  async function run(action: string, id?: string) {
    if (!box || busy) return;
    setBusy(true);
    setError('');
    try {
      if (action === 'start' && source === 'csv' && (!file || file.size > 1000000))
        throw Error('Selecione um CSV de até 1 MB.');
      const payload =
        action === 'pause'
          ? { paused: !box.recovery_paused }
          : action === 'start'
            ? {
                source,
                mailboxId: box.id,
                days,
                includeSent,
                mapping: source === 'csv' ? mapping : undefined,
                csv: source === 'csv' ? await readCsv(file!) : undefined,
              }
            : { id };
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, action, clientId: box.client_id }),
      });
      const result = await response.json();
      if (response.ok && source === 'csv' && action === 'start') {
        try {
          localStorage.setItem('history:' + client + JSON.stringify(headers), JSON.stringify(mapping));
        } catch {}
      }
      if (!response.ok) {
        if (response.status === 409) await load();
        throw Error(result.error || 'Não foi possível atualizar a importação.');
      }
      setUndo('');
      setFile(undefined);
      await load();
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha na importação. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={close}
      title="Importar histórico"
      subtitle="Traga conversas comerciais para a Unibox e a fila Hoje."
    >
      <div className="space-y-5 text-sm">
        {!data && !error && <p>Carregando caixas…</p>}
        {data && !box && <p>Vincule uma caixa de e-mail a um cliente ativo para começar.</p>}
        {box && (
          <>
            <label className="block">
              Caixa comercial
              <select
                disabled={busy}
                className={field}
                value={box.id}
                onChange={(e) => {
                  select(e.target.value);
                  setUndo('');
                  setError('');
                  setFile(undefined);
                }}
              >
                {data!.boxes.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · {b.email}
                  </option>
                ))}
              </select>
            </label>
            {box.recovery_paused && (
              <p className="text-sm text-copy">
                Sugestões pausadas para {box.name}. Os compromissos manuais continuam disponíveis.
              </p>
            )}
            {current ? (
              <div className="space-y-4 border-t border-line pt-4">
                <h3 className="font-semibold">
                  {current.status === 'preview'
                    ? 'Prévia'
                    : polling
                      ? 'Leitura em andamento'
                      : 'Leitura interrompida'}{' '}
                  · {current.source.toUpperCase()}
                </h3>
                <p className="text-copy break-words">
                  {box.email} · {date(current.since_at)} a {date(current.until_at)} · {current.scanned}{' '}
                  lidas · {current.skipped} ignoradas
                </p>
                {polling && (
                  <p role="status">Pode fechar esta janela. Volte aqui para confirmar a importação.</p>
                )}
                {current.error && <p className="text-danger">{current.error}</p>}
                {current.status === 'preview' && (
                  <>
                    <p className="font-medium">
                      Mensagens encontradas ({current.processed}) · Contatos ({current.contacts}) ·
                      Descadastros ({current.blocked})
                    </p>
                    <p className="text-copy">
                      Contatos bloqueados e vínculos ambíguos ficam fora da fila. Descadastros serão
                      mantidos mesmo se você desfizer a importação.
                    </p>
                    {!current.sent_covered && (
                      <p>Enviados sem cobertura completa. As sugestões irão para Conferir.</p>
                    )}
                  </>
                )}
                <div className="flex justify-end gap-2 flex-wrap">
                  <button
                    className="btn secondary"
                    disabled={busy}
                    onClick={() => run('cancel', current.id)}
                  >
                    Cancelar leitura
                  </button>
                  {current.status === 'failed' && (
                    <button className="btn" disabled={busy} onClick={() => run('retry', current.id)}>
                      Tentar novamente
                    </button>
                  )}
                  {current.status === 'preview' && current.processed > 0 && (
                    <button className="btn" disabled={busy} onClick={() => run('apply', current.id)}>
                      Confirmar importação
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <form
                key={box.id}
                className="space-y-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run('start');
                }}
              >
                <div className="grid grid-cols-2 gap-3">
                  <label>
                    Origem
                    <select
                      className={field}
                      value={source}
                      onChange={(e) => {
                        setSource(e.target.value);
                        setFile(undefined);
                        setError('');
                      }}
                    >
                      <option value="imap">E-mail (IMAP)</option>
                      <option value="csv">Arquivo CSV</option>
                    </select>
                  </label>
                  <label>
                    Período
                    <select
                      className={field}
                      value={days}
                      onChange={(e) => setDays(Number(e.target.value))}
                    >
                      {[90, 60, 30, 7].map((n) => (
                        <option value={n} key={n}>
                          Últimos {n} dias
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {source === 'imap' ? (
                  <div className="space-y-3">
                    <p className="text-copy">
                      Leitura da entrada para contatos já vinculados a este cliente. As mensagens
                      permanecem como estão na caixa.
                    </p>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={includeSent}
                        onChange={(e) => setIncludeSent(e.target.checked)}
                      />
                      Incluir enviados para conferir respostas
                    </label>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <input
                      className="w-full text-sm"
                      aria-label="Arquivo CSV"
                      type="file"
                      accept=".csv,text/csv"
                      required={!file}
                      onChange={(e) => void pick(e.target.files?.[0])}
                    />
                    {file && (
                      <details open={mapping.includes(-1) || undefined}>
                        <summary className="font-medium cursor-pointer">
                          Correspondência de colunas
                        </summary>
                        {columns.map((col, i) => (
                          <label key={col} className="grid grid-cols-2 items-center">
                            {['E-mail', 'Data', 'Direção', 'Assunto', 'Mensagem'][i]}
                            <select
                              className={field}
                              value={mapping[i]}
                              onChange={(e) =>
                                setMapping(mapping.map((n, k) => (i === k ? Number(e.target.value) : n)))
                              }
                            >
                              <option value={-1}>Selecionar</option>
                              {headers.map((h, k) => (
                                <option value={k} key={k}>
                                  {h}
                                </option>
                              ))}
                            </select>
                          </label>
                        ))}
                      </details>
                    )}
                    <p className="text-xs leading-relaxed text-copy">
                      Até 1.000 mensagens e 1 MB em UTF-8. Use o e-mail do contato, data AAAA-MM-DD ou ISO
                      com fuso e direção recebida ou enviada.
                    </p>
                    <a
                      download="historico.csv"
                      className="inline-block text-accent font-medium"
                      href={
                        'data:text/csv;charset=utf-8,' +
                        encodeURIComponent('email;data;direcao;assunto;mensagem\r\n')
                      }
                    >
                      Baixar modelo CSV
                    </a>
                  </div>
                )}
                <label className="flex gap-2 items-start break-words [&>span]:min-w-0">
                  <input required type="checkbox" className="mt-1 shrink-0" />
                  <span>
                    Autorizo a leitura deste histórico comercial de {box.email} para recuperar
                    oportunidades.
                  </span>
                </label>
                <div className="flex flex-wrap gap-3 justify-between items-center">
                  <p className="text-xs text-muted">Prévia por 24 h · Sem envios automáticos</p>
                  <button className="btn" disabled={busy}>
                    {busy ? 'Preparando…' : 'Preparar prévia'}
                  </button>
                </div>
              </form>
            )}
            {jobs.some((j) => j.status === 'applied') && (
              <details className="border-t border-line pt-4" open={!!undo || undefined}>
                <summary className="cursor-pointer font-medium">Importações concluídas</summary>
                {jobs
                  .filter((j) => j.status === 'applied')
                  .map((j) => (
                    <div key={j.id} className="mt-4 space-y-2 text-copy">
                      <div className="flex flex-wrap justify-between gap-2">
                        <span>
                          {date(j.created_at)} · {j.source.toUpperCase()} · {j.processed} importadas ·{' '}
                          {j.skipped} ignoradas
                        </span>
                        <button
                          disabled={busy}
                          className="text-accent"
                          onClick={() => setUndo(undo === j.id ? '' : j.id)}
                        >
                          {undo === j.id ? 'Cancelar' : 'Desfazer'}
                        </button>
                      </div>
                      {undo === j.id && (
                        <>
                          <p>
                            Remover o histórico deste lote? Mensagens originais, ações manuais e bloqueios
                            serão preservados.
                          </p>
                          <button
                            disabled={busy}
                            className="btn secondary"
                            onClick={() => run('undo', j.id)}
                          >
                            Remover histórico do lote
                          </button>
                        </>
                      )}
                    </div>
                  ))}
              </details>
            )}
            <details className="text-copy border-t border-line pt-3">
              <summary className="cursor-pointer">Sugestões de {box.name}</summary>
              <p className="my-3 text-xs">
                A pausa vale para todas as caixas deste cliente. Retornos manuais continuam na fila.
              </p>
              <button disabled={busy} className="btn secondary" onClick={() => run('pause')}>
                {box.recovery_paused ? 'Reativar sugestões' : 'Pausar sugestões'}
              </button>
            </details>
          </>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
