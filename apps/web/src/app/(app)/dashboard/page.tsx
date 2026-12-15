'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowUpRight,
  ChartNoAxesColumn,
  ChevronDown,
  RefreshCw,
  Upload,
  UserRound,
  CalendarDays,
  Clock3,
} from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { Modal } from '@/components/ui';
import Radar from '@/components/commercial/Radar';
import Results from '@/components/commercial/Results';
import { Evaluate } from '@/components/commercial/common';
import Indicators from './Indicators';
import HistoryImport from './HistoryImport';

const reasons = {
  proposal: 'Pedido de proposta',
  interest: 'Interesse sem resposta',
  return: 'Retorno combinado',
  absence: 'Fim da ausência',
  check: 'Data a confirmar',
  commitment: 'Compromisso',
};
type Item = {
  id: string;
  key: string;
  clientId: string;
  client: string;
  contact: string;
  company: string | null;
  email: string;
  group: string;
  subject: string;
  evidence: string;
  reason: keyof typeof reasons;
  due: string;
  received?: string;
  owner: string | null;
  ownerId: string | null;
  lastSent?: string;
  lastText?: string;
  source: string;
  incomplete: boolean;
  review: boolean;
};
type Data = {
  items: Item[];
  users: { id: string; name: string }[];
  me: string;
  canImport: boolean;
  metrics: { replies: string; qualified: string };
};
const labels = {
  assign: 'Atribuir',
  snooze: 'Adiar',
  meeting: 'Registrar reunião',
  resolved: 'Já resolvido',
  dismiss: 'Não se aplica',
  block: 'Bloquear',
};
type Action = keyof typeof labels;
const zone = 'America/Sao_Paulo';
const fmt = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(date).toLocaleString('pt-BR', { timeZone: zone, ...options });
const day = (date: Date) => date.toLocaleDateString('sv-SE', { timeZone: zone });
const field = 'block mt-2 w-full border border-rule px-3 py-2 text-sm';
const nowLocal = () => new Date(Date.now() - 10800000).toISOString().slice(0, 16);

function Change({
  item,
  action,
  data,
  close,
  refresh,
}: {
  item: Item;
  action: Action;
  data: Data;
  close: () => void;
  refresh: () => void;
}) {
  const [outcome, setOutcome] = useState('held');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [requestKey] = useState(() => crypto.randomUUID());
  const tomorrow = day(new Date(Date.now() + 86400000)) + 'T09:00';
  async function submit(form: FormData) {
    setBusy(true);
    setError('');
    const at = form.get('at');
    try {
      const res = await fetch('/api/today', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadId: item.id,
          key: item.key,
          clientId: item.clientId,
          action,
          requestKey,
          owner: form.get('owner') || undefined,
          at: at ? new Date(at + '-03:00').toISOString() : undefined,
          outcome: action === 'meeting' ? outcome : undefined,
          next: form.get('next') || undefined,
          confirmed: form.has('confirmed'),
        }),
      });
      if (!res.ok) {
        setError((await res.json()).error || 'Não foi possível salvar.');
        if (res.status === 409) refresh();
        return;
      }
      close();
      refresh();
    } catch {
      setError('Falha de conexão. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={close}
      title={labels[action]}
      subtitle={item.email + ' · ' + item.client}
      maxWidth="max-w-md"
    >
      <form action={submit} className="space-y-5 text-sm">
        {action === 'assign' && (
          <label className="block">
            Responsável
            <select required name="owner" className={field} defaultValue={item.ownerId || data.me}>
              {data.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                  {u.id === data.me ? ' (eu)' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        {action === 'meeting' && (
          <label className="block">
            Situação
            <select className={field} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
              <option value="scheduled">Agendada</option>
              <option value="held">Realizada</option>
              <option value="qualified">Realizada e qualificada</option>
              <option value="missed">Não compareceu</option>
              <option value="cancelled">Cancelada</option>
            </select>
          </label>
        )}
        {(action === 'meeting' || action === 'snooze') && (
          <label className="block">
            {action === 'snooze' ? 'Retomar em' : 'Data da reunião'} · Brasília
            <input
              type="datetime-local"
              key={outcome}
              name="at"
              className={field}
              required
              defaultValue={action === 'snooze' || outcome === 'scheduled' ? tomorrow : nowLocal()}
            />
          </label>
        )}
        {outcome === 'qualified' && (
          <>
            <label className="flex gap-2 items-start">
              <input className="mt-1 shrink-0" type="checkbox" name="confirmed" required />O contato
              compareceu e confirmou uma necessidade.
            </label>
            <label className="block">
              Próximo passo
              <input name="next" required maxLength={240} className={field} />
            </label>
          </>
        )}
        {action === 'meeting' && outcome === 'scheduled' && (
          <p className="text-copy">
            A conversa volta à fila no horário marcado para registrar o resultado. Nenhum convite será
            enviado.
          </p>
        )}
        {action === 'block' && (
          <p>
            Este contato deixará de receber e-mails de {item.client}. Os retornos abertos serão
            cancelados.
          </p>
        )}
        {(action === 'dismiss' || action === 'resolved') && (
          <p>Esta pendência sairá de Hoje. A conversa continuará disponível na Unibox.</p>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn secondary" onClick={close}>
            Cancelar
          </button>
          <button className="btn" disabled={busy}>
            {busy ? 'Salvando…' : action === 'block' ? 'Bloquear contato' : 'Confirmar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Queue({ client, tab, setTab }: { client: string; tab: string; setTab: (t: string) => void }) {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);

  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState('');
  const [changing, setChanging] = useState<{ item: Item; action: Action }>();
  const [showImport, setShowImport] = useState(false);
  const [stats, setStats] = useState(false);
  const [limit, setLimit] = useState(25);
  useEffect(() => {
    const c = new AbortController();
    setError(false);
    fetch('/api/today?clientId=' + client, { signal: c.signal })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const result: Data = await res.json();
        if (!c.signal.aborted) setData(result);
      })
      .catch(() => {
        if (!c.signal.aborted) setError(true);
      });
    return () => c.abort();
  }, [client, revision]);
  useEffect(() => {
    window.addEventListener('focus', refresh);
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, 60000);
    return () => {
      window.removeEventListener('focus', refresh);
      clearInterval(timer);
    };
  }, [refresh]);
  const items = (data?.items || []).filter(
    (i) => !filter || (filter === 'mine' ? i.ownerId === data?.me : !i.ownerId),
  );
  const active = items.filter((i) => !i.review);
  const review = items.filter((i) => i.review);
  const list = tab === 'act' ? active : review;
  const groups = new Map<string, Item[]>();
  for (const item of list) {
    if (!groups.has(item.group)) groups.set(item.group, []);
    groups.get(item.group)!.push(item);
  }
  if (stats)
    return (
      <div className="space-y-5">
        <button className="inline-flex items-center gap-2 text-sm" onClick={() => setStats(false)}>
          <ArrowLeft size={15} /> Hoje
        </button>
        <Indicators />
      </div>
    );
  return (
    <div className="space-y-8">
      <header className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 className="page-title">Hoje</h1>
          <p className="text-sm text-copy first-letter:uppercase" suppressHydrationWarning>
            {fmt(new Date().toISOString(), { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button className="btn secondary" onClick={() => setStats(true)}>
            <ChartNoAxesColumn />
            Indicadores
          </button>
          {data?.canImport && (
            <button className="btn" onClick={() => setShowImport(true)}>
              <Upload />
              Importar histórico
            </button>
          )}
        </div>
      </header>
      <section>
        <div className="flex flex-wrap-reverse items-center justify-between gap-x-4 gap-y-2 border-b border-rule">
          <div className="flex gap-3 sm:gap-6 text-[13px] sm:text-sm font-semibold flex-wrap">
            {(['act', 'review', 'radar', 'results'] as const).map((t) => (
              <button
                key={t}
                aria-pressed={tab === t}
                onClick={() => {
                  setTab(t);
                  setLimit(25);
                }}
                className={
                  'flex items-center gap-2 py-4 border-b-2 ' +
                  (tab === t ? 'border-ink' : 'border-transparent text-muted hover:text-ink')
                }
              >
                {t === 'act'
                  ? 'Para agir'
                  : t === 'review'
                    ? 'Conferir'
                    : t === 'radar'
                      ? 'Radar'
                      : 'Resultados'}{' '}
                {(t === 'act' || t === 'review') && (
                  <span className={'tabular-nums text-xs ' + (tab === t ? 'text-accent' : '')}>
                    {data ? (t === 'act' ? active : review).length : '–'}
                  </span>
                )}
              </button>
            ))}
          </div>
          {(tab === 'act' || tab === 'review') && (
            <div className="flex gap-2 items-center">
              <select
                aria-label="Filtrar por responsável"
                className="border border-line px-3 text-sm"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setLimit(25);
                }}
              >
                <option value="">Todos os responsáveis</option>
                <option value="mine">Minhas conversas</option>
                <option value="free">Sem responsável</option>
              </select>
              <button className="icon-button" onClick={refresh} aria-label="Atualizar fila">
                <RefreshCw size={15} />
              </button>
            </div>
          )}
        </div>
        {tab === 'radar' ? (
          <Radar client={client} />
        ) : tab === 'results' ? (
          <Results client={client} />
        ) : error ? (
          <button className="text-danger text-sm py-8" onClick={refresh}>
            Não foi possível carregar a fila. Tentar novamente
          </button>
        ) : !data ? (
          <p role="status" className="py-10 text-sm text-muted">
            Carregando conversas…
          </p>
        ) : !list.length ? (
          <div className="py-14 space-y-2 border-b border-line">
            <h2 className="section-title">
              {filter
                ? 'Nenhuma conversa com este filtro'
                : tab === 'review'
                  ? 'Tudo conferido'
                  : 'Nenhuma retomada pendente'}
            </h2>
            {filter ? (
              <button className="text-sm text-accent" onClick={() => setFilter('')}>
                Limpar filtro
              </button>
            ) : tab === 'act' && review.length ? (
              <button className="text-sm text-accent" onClick={() => setTab('review')}>
                Conferir histórico ({review.length}) →
              </button>
            ) : (
              <p className="text-sm text-copy">
                {tab === 'act'
                  ? 'Pedidos sem resposta e retornos vencidos aparecem aqui.'
                  : 'Conversas com data ou histórico incerto aparecem aqui.'}
              </p>
            )}
          </div>
        ) : (
          <>
            {tab === 'review' && (
              <p className="text-sm text-copy py-4 border-b border-line">
                Confira o histórico e os enviados antes de retomar estas conversas.
              </p>
            )}
            {[...groups.entries()].slice(0, limit).map(([group, rows]) => (
              <article
                key={group}
                className="grid gap-2 md:grid-cols-[24%_1fr] md:gap-6 border-b border-line py-5"
              >
                <div className="min-w-0">
                  <h2 className="font-semibold tracking-tight break-words">
                    {rows[0].company || rows[0].contact}
                  </h2>
                  <p className="text-xs mt-1 text-muted break-words">{rows[0].client}</p>
                </div>
                <div className="min-w-0 divide-y divide-line">
                  {rows.map((i) => {
                    const open = expanded === i.key,
                      due = day(new Date(i.due)),
                      today = day(new Date());
                    const link =
                      '/unibox?' +
                      new URLSearchParams({
                        threadId: i.id,
                        recovery: i.key,
                        reason: i.reason,
                        ...(i.review ? { review: '1' } : {}),
                      });
                    const change = (action: Action) => setChanging({ item: i, action });
                    return (
                      <div key={i.key} className="py-4 first:pt-0 last:pb-0">
                        <div className="flex gap-3 items-start justify-between">
                          <button
                            className="min-w-0 text-left grow group"
                            aria-expanded={open}
                            onClick={() => setExpanded(open ? '' : i.key)}
                          >
                            <span className="flex items-center gap-2 text-sm font-semibold group-hover:text-accent">
                              {reasons[i.reason]}
                              <ChevronDown size={14} className={open ? 'rotate-180' : ''} />
                            </span>
                            <span
                              className={
                                'block mt-1 text-sm text-copy break-words ' + (open ? '' : 'line-clamp-2')
                              }
                            >
                              {i.evidence || i.subject}
                            </span>
                          </button>
                          <Link
                            className="shrink-0 inline-flex items-center gap-1 text-sm text-accent font-semibold hover:underline"
                            href={link}
                          >
                            {i.review ? 'Conferir' : 'Retomar'}
                            <ArrowUpRight size={15} />
                          </Link>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-xs text-muted [&>button]:min-h-8">
                          <div className="flex items-center gap-3 max-w-full w-full lg:w-auto">
                            {i.company && <span className="truncate text-copy">{i.contact}</span>}
                            <span className={due < today ? 'text-ink' : ''}>
                              {due === today ? 'Hoje' : fmt(i.due, { day: 'numeric', month: 'short' })} ·{' '}
                              {fmt(i.due, { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                          <button
                            onClick={() => change('assign')}
                            className="flex items-center gap-1 hover:text-accent"
                          >
                            <UserRound size={13} />
                            {i.owner || 'Atribuir'}
                          </button>
                          <button
                            onClick={() => change('snooze')}
                            className="flex items-center gap-1 hover:text-accent"
                          >
                            <Clock3 size={13} />
                            Adiar
                          </button>
                          <button
                            onClick={() => change('meeting')}
                            className="flex items-center gap-1 hover:text-accent"
                          >
                            <CalendarDays size={13} />
                            Registrar reunião
                          </button>
                        </div>
                        {open && (
                          <div className="mt-4 bg-soft p-4 space-y-2 text-sm text-copy break-words">
                            <p className="font-medium text-ink">{i.subject}</p>
                            <p>
                              {i.email} · {i.source === 'unibox' ? 'Unibox' : i.source.toUpperCase()}
                              {i.received
                                ? ' · ' + fmt(i.received, { dateStyle: 'short', timeStyle: 'short' })
                                : ''}
                            </p>
                            {i.lastSent && (
                              <p>
                                Último envio ·{' '}
                                {fmt(i.lastSent, { dateStyle: 'short', timeStyle: 'short' })} ·{' '}
                                {i.lastText}
                              </p>
                            )}
                            {i.incomplete && (
                              <p>O histórico pode não incluir todas as respostas enviadas.</p>
                            )}
                            <Evaluate client={i.clientId} thread={i.id} item={i.key} />
                            <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-medium pt-2">
                              {(['resolved', 'dismiss', 'block'] as const).map((a) => (
                                <button
                                  key={a}
                                  className={
                                    a === 'block' ? 'text-danger hover:underline' : 'hover:underline'
                                  }
                                  onClick={() => change(a)}
                                >
                                  {labels[a]}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </article>
            ))}
            {groups.size > limit && (
              <button className="btn secondary mt-5" onClick={() => setLimit(limit + 25)}>
                Mostrar mais
              </button>
            )}
          </>
        )}
      </section>
      {data && (tab === 'act' || tab === 'review') && (
        <footer className="text-xs text-muted flex gap-x-5 gap-y-2 flex-wrap">
          <span>Últimos 30 dias</span>
          <span>
            Conversas retomadas <b className="tabular-nums text-ink">{data.metrics.replies}</b>
          </span>
          <span>
            Conversas com reunião qualificada{' '}
            <b className="tabular-nums text-ink">{data.metrics.qualified}</b>
          </span>
        </footer>
      )}
      {data && changing && (
        <Change {...changing} data={data} close={() => setChanging(undefined)} refresh={refresh} />
      )}
      {showImport && (
        <HistoryImport client={client} close={() => setShowImport(false)} refresh={refresh} />
      )}
    </div>
  );
}

export default function Dashboard() {
  const { selectedClientId, setSelectedClientId } = useClientScope();
  const [tab, setTab] = useState('act');
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('connect') && params.get('client')) {
      setTab('radar');
      setSelectedClientId(params.get('client')!);
    }
  }, [setSelectedClientId]);
  return <Queue client={selectedClientId} tab={tab} setTab={setTab} key={selectedClientId} />;
}
