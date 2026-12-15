'use client';

import { useState, useEffect, useCallback, useRef, useLayoutEffect } from 'react';
import Link from 'next/link';
import { MoreHorizontal, X, RefreshCw } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { Modal } from '@/components/ui';
import Results from '@/components/commercial/Results';
import { Evaluate } from '@/components/commercial/common';
import { Conversation } from '../unibox/Conversation';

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
              defaultValue={
                action === 'snooze' || outcome === 'scheduled'
                  ? tomorrow
                  : item.reason === 'commitment' && item.evidence.includes('resultado da reunião')
                    ? new Date(Date.parse(item.due) - 10800000).toISOString().slice(0, 16)
                    : nowLocal()
              }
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
          <p>Esta pendência sairá de Hoje. A conversa continuará disponível em Conversas.</p>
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

function Queue({ client }: { client: string }) {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);

  const { rememberView } = useClientScope();
  const saved = rememberView.current.get(client);
  const [filter, setFilter] = useState(saved?.filter || '');
  const [tab, setTab] = useState(saved?.tab || 'act');
  const [restored, restore] = useState(false);
  useEffect(() => {
    if (data && !restored) {
      restore(true);
      if (saved?.position) window.scrollTo(0, saved.position);
    }
  }, [data, restored, saved]);
  useEffect(() => {
    if (!restored) return;
    const save = () => rememberView.current.set(client, { tab, filter, position: window.scrollY });
    save();
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, [restored, tab, filter, client, rememberView]);

  const [expanded, setExpanded] = useState('');
  const [changing, setChanging] = useState<{ item: Item; action: Action }>();
  const [current, select] = useState<Item>();
  const trigger = useRef<{ element: HTMLButtonElement; offset: number } | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const detail = panel.current;
    if (!detail) return;
    const narrow = matchMedia('(max-width: 1023px)');
    const muted = new Set<HTMLElement>();
    function restorePage() {
      for (const node of muted) node.inert = false;
      muted.clear();
    }
    function sync() {
      restorePage();
      if (!narrow.matches || !detail) return;
      // On small screens the panel covers the app. Keep its controls as the only tab stops.
      let child: HTMLElement = detail;
      while (child.parentElement) {
        for (const sibling of Array.from(child.parentElement.children)) {
          if (sibling !== child && sibling instanceof HTMLElement && !sibling.inert) {
            sibling.inert = true;
            muted.add(sibling);
          }
        }
        child = child.parentElement;
      }
      if (!detail.contains(document.activeElement)) detail.querySelector('button')?.focus();
    }
    sync();
    narrow.addEventListener('change', sync);
    return () => {
      restorePage();
      narrow.removeEventListener('change', sync);
    };
  }, [current]);
  const close = () => {
    const previous = trigger.current;
    select(undefined);
    requestAnimationFrame(() => {
      if (previous?.element.isConnected) {
        previous.element.focus({ preventScroll: true });
        window.scrollTo({ top: previous.offset, behavior: 'instant' });
      } else document.getElementById('conteudo')?.focus({ preventScroll: true });
    });
  };
  const [sent, report] = useState('');
  const [reviewed, mark] = useState(false);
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
  const list =
    tab === 'mine'
      ? active.filter((i) => i.reason === 'commitment' && i.ownerId === data?.me)
      : tab === 'act'
        ? active
        : review;
  const groups = new Map<string, Item[]>();
  for (const item of list) {
    if (!groups.has(item.group)) groups.set(item.group, []);
    groups.get(item.group)!.push(item);
  }
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap gap-4 items-center justify-between">
        <h1 className="page-title">Hoje</h1>
        <span className="text-copy text-sm first-letter:uppercase" suppressHydrationWarning>
          {fmt(new Date().toISOString(), { weekday: 'long', day: 'numeric', month: 'long' })}
        </span>
      </header>
      <section>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line">
          <nav className="section-nav" aria-label="Fila comercial">
            {(['act', 'review', 'mine'] as const).map((t) => (
              <button
                key={t}
                aria-pressed={tab === t}
                onClick={() => {
                  select(undefined);
                  setTab(t);
                  setLimit(25);
                  setExpanded('');
                  setFilter('');
                }}
              >
                {t === 'act' ? 'Para agir' : t === 'review' ? 'Conferir' : 'Meus retornos'}{' '}
                {t === 'mine' ? '' : t === 'act' ? active.length : review.length}
              </button>
            ))}
          </nav>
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
        {sent && (
          <p role="status" className="text-sm text-accent py-3">
            {sent}
          </p>
        )}
        <div className={current ? 'daily-split' : ''}>
          <div className="min-w-0">
            {error ? (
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
                {data.canImport && tab === 'act' && !filter && !review.length && (
                  <Link className="text-sm text-accent inline-block py-2" href="/imports">
                    Importar histórico
                  </Link>
                )}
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
                      : tab === 'mine'
                        ? 'Seus lembretes vencidos aparecem aqui.'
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
                {Array.from(groups.entries())
                  .slice(0, limit)
                  .map(([group, rows]) => (
                    <article key={group}>
                      {rows.map((i) => {
                        const change = (action: Action) => setChanging({ item: i, action });
                        const open = expanded === i.key;
                        const meeting =
                          i.reason === 'commitment' && i.evidence.includes('resultado da reunião');
                        const due = new Date(i.due);
                        return (
                          <div
                            key={i.key}
                            className={'daily-item ' + (current?.key === i.key ? 'selected' : '')}
                          >
                            <div className="daily-main">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                                  <h2 className="text-base font-semibold break-words">
                                    {i.company || i.contact}
                                  </h2>
                                  <span className="text-xs text-muted">
                                    {!client && i.client + ' · '}
                                    {day(due) !== day(new Date()) &&
                                      fmt(i.due, { day: 'numeric', month: 'short' }) + ' · '}
                                    {fmt(i.due, { hour: '2-digit', minute: '2-digit' })}
                                  </span>
                                </div>
                                <p className="text-sm text-copy mt-1 break-words line-clamp-2">
                                  {i.company && i.contact + ' · '}
                                  {i.reason !== 'commitment' && reasons[i.reason] + ' · '}
                                  {i.evidence || i.subject}
                                </p>
                                <p className="text-xs text-muted mt-1">{i.owner || 'Sem responsável'}</p>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  className="text-accent font-semibold text-sm min-h-11"
                                  onClick={(e) => {
                                    if (meeting) return change('meeting');
                                    trigger.current = {
                                      element: e.currentTarget,
                                      offset: window.scrollY,
                                    };
                                    mark(false);
                                    select(i);
                                    setExpanded('');
                                    report('');
                                  }}
                                >
                                  {meeting ? 'Registrar' : i.review ? 'Conferir' : 'Retomar'}
                                </button>
                                <button
                                  className="icon-button"
                                  aria-expanded={open}
                                  aria-label={'Mais ações para ' + i.contact}
                                  onClick={() => setExpanded(open ? '' : i.key)}
                                >
                                  <MoreHorizontal size={18} />
                                </button>
                              </div>
                            </div>
                            {open && (
                              <div className="space-y-3 mt-3 text-sm break-words">
                                <p>{i.evidence}</p>
                                <p className="text-xs text-muted">
                                  {i.email} · {i.source}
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
                                {i.incomplete && <p>Histórico de enviados incompleto.</p>}
                                <div className="flex flex-wrap gap-x-5 gap-y-2">
                                  {(Object.keys(labels) as Action[]).map((a) => (
                                    <button
                                      key={a}
                                      onClick={() => change(a)}
                                      className={a === 'block' ? 'text-danger' : 'text-accent'}
                                    >
                                      {labels[a]}
                                    </button>
                                  ))}
                                </div>
                                <Evaluate client={i.clientId} thread={i.id} item={i.key} />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </article>
                  ))}
                {groups.size > limit && (
                  <button className="btn secondary mt-5" onClick={() => setLimit(limit + 25)}>
                    Mostrar mais
                  </button>
                )}
              </>
            )}
          </div>
          {current && (
            <div
              ref={panel}
              role="region"
              aria-label="Conversa selecionada"
              className="daily-detail"
              key={current.key}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close();
              }}
            >
              <div className="flex justify-between items-center px-4 border-b border-line gap-3">
                <span className="text-sm font-semibold">{current.client}</span>
                <button autoFocus className="icon-button" aria-label="Voltar à fila" onClick={close}>
                  <X size={18} />
                </button>
              </div>
              {current.review && !reviewed ? (
                <div className="p-5 text-sm space-y-4">
                  <p>
                    {current.incomplete
                      ? 'Histórico parcial. Confira os enviados na caixa de origem antes de responder.'
                      : 'Confira a data do retorno e a última mensagem enviada.'}
                  </p>
                  <p>{current.lastText || 'Histórico de enviados incompleto.'}</p>
                  <button className="btn secondary" onClick={() => mark(true)}>
                    Conferi os enviados · Abrir conversa
                  </button>
                </div>
              ) : (
                <Conversation
                  activeId={current.id}
                  recovery={current}
                  close={close}
                  clearRecovery={() => {
                    report('Resposta enviada.');
                    close();
                  }}
                  loadThreads={async () => {
                    refresh();
                  }}
                />
              )}
            </div>
          )}
        </div>
        {tab === 'review' && client && <Results client={client} mode="review" />}
      </section>
      {data && changing && (
        <Change {...changing} data={data} close={() => setChanging(undefined)} refresh={refresh} />
      )}
    </div>
  );
}

export default function Dashboard() {
  const { selectedClientId, setSelectedClientId } = useClientScope();

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('connect') && params.get('client')) {
      window.location.replace('/preferences?' + params);
      setSelectedClientId(params.get('client')!);
    }
  }, [setSelectedClientId]);
  return <Queue client={selectedClientId} key={selectedClientId} />;
}
