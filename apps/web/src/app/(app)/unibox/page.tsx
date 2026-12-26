'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Inbox, RefreshCw, Search } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { AiCategoryBadge } from '@/components/ui';
import { sources, useData, useSettled } from '@/lib/data';
import { Conversation } from './Conversation';
import { Unmatched } from './Unmatched';

interface ThreadSummary {
  id: string;
  client_id: string | null;
  client_name: string | null;
  mailbox_email: string;
  contact_email: string;
  contact_name: string | null;
  lead_company: string | null;
  subject: string;
  ai_category: string;
  ai_summary: string | null;
  last_snippet: string | null;
  last_message_at: string;
  next_due_at: string | null;
  is_unread: boolean;
}
type List = { threads: ThreadSummary[]; unread: number; unmatched: number; next: string | null };

const FILTERS = [
  { id: 'replies', label: 'Respostas' },
  { id: 'unread', label: 'Não lidas' },
  { id: 'interested', label: 'Interessados' },
  { id: 'info_requested', label: 'Pediram informações' },
  { id: 'returns', label: 'Retornos' },
];
const MORE = [
  { id: 'ooo', label: 'Ausentes' },
  { id: 'not_interested', label: 'Sem interesse' },
  { id: 'unsubscribe', label: 'Descadastrados' },
  { id: 'unclassified', label: 'A revisar' },
  { id: 'sent', label: 'Enviadas sem resposta' },
  { id: 'archived', label: 'Arquivadas' },
];
const EMPTY: Record<string, string> = {
  replies: 'As respostas aparecem aqui depois do primeiro envio.',
  unread: 'Tudo lido.',
  returns: 'Nenhum retorno combinado.',
  sent: 'Nenhum envio sem resposta.',
  archived: 'Nenhuma conversa arquivada.',
};

const day = (d: Date) => d.toLocaleDateString('sv-SE');
function when(value: string) {
  const at = new Date(value);
  return day(at) === day(new Date())
    ? at.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : at.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}

export default function UniboxPage() {
  const { selectedClientId } = useClientScope();
  return <InboxView key={selectedClientId} client={selectedClientId} />;
}

function InboxView({ client }: { client: string }) {
  const { canManage } = useClientScope();
  const [category, setCategory] = useState('replies');
  const [text, setText] = useState('');
  const search = useSettled(text.trim(), 300);
  const [link] = useState(() => {
    const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
    return {
      id: params.get('threadId') || '',
      key: params.get('recovery') || '',
      reason: params.get('reason') || '',
      review: params.has('review'),
    };
  });
  const [recovery, setRecovery] = useState(link.key ? link : null);
  const [activeId, setActiveId] = useState(link.id);
  const [showDetail, setShowDetail] = useState(Boolean(link.id));
  useEffect(() => {
    // The address opened one conversation. Reloading later should show the inbox.
    if (link.id) window.history.replaceState(null, '', window.location.pathname);
  }, [link]);

  let url = sources.inbox(client).replace('category=replies', 'category=' + category);
  if (search.length > 1) url += '&q=' + encodeURIComponent(search);
  if (link.id && category === 'replies' && !search) url += '&threadId=' + link.id;
  const { data, error, reload, update } = useData<List>(url, { every: 30_000 });

  // Older pages stay below the live first page.
  const [older, setOlder] = useState<{ url: string; threads: ThreadSummary[]; next: string | null }>();
  const [loadingMore, setLoadingMore] = useState(false);
  const extra = older?.url === url ? older : undefined;
  const next = extra ? extra.next : data?.next;
  const threads = React.useMemo(() => {
    const seen = new Set<string>();
    return [...(data?.threads || []), ...(extra?.threads || [])].filter(
      (t) => !seen.has(t.id) && Boolean(seen.add(t.id)),
    );
  }, [data, extra]);

  async function loadMore() {
    if (!next) return;
    setLoadingMore(true);
    try {
      const res = await fetch(url + '&before=' + encodeURIComponent(next));
      if (!res.ok) throw Error();
      const page: List = await res.json();
      setOlder({ url, threads: [...(extra?.threads || []), ...page.threads], next: page.next });
    } catch {
      // The button stays available for another try.
    } finally {
      setLoadingMore(false);
    }
  }

  const refresh = useCallback(async () => {
    setOlder(undefined);
    await reload();
  }, [reload]);

  const active = threads.find((t) => t.id === activeId);
  function open(t: ThreadSummary) {
    setActiveId(t.id);
    setShowDetail(true);
    if (t.is_unread)
      update((list) => ({
        ...list,
        unread: Math.max(0, list.unread - 1),
        threads: list.threads.map((x) => (x.id === t.id ? { ...x, is_unread: false } : x)),
      }));
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">Conversas</h1>
        <div className="flex items-center gap-3 flex-wrap">
          <Unmatched client={client} total={data?.unmatched || 0} changed={reload} />
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
            <input
              type="search"
              aria-label="Buscar conversas"
              placeholder="Nome, e-mail, empresa ou assunto"
              className="w-72 max-w-full border border-line bg-white py-2 pl-9 pr-3 text-sm"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <button className="icon-button" aria-label="Atualizar conversas" onClick={refresh}>
            <RefreshCw size={15} />
          </button>
        </div>
      </div>
      <div className="filters">
        {FILTERS.map((tab) => (
          <button key={tab.id} aria-pressed={category === tab.id} onClick={() => setCategory(tab.id)}>
            {tab.label}
            {tab.id === 'unread' && data?.unread ? <span className="count">{data.unread}</span> : null}
          </button>
        ))}
        <select
          aria-label="Mais filtros"
          className="filter-more"
          data-active={MORE.some((m) => m.id === category)}
          value={MORE.some((m) => m.id === category) ? category : ''}
          onChange={(e) => setCategory(e.target.value || 'replies')}
        >
          <option value="">Mais filtros</option>
          {MORE.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </div>

      <div className="inbox">
        <div className={`thread-list divide-y divide-line ${showDetail ? 'hidden lg:block' : ''}`}>
          {error ? (
            <button className="p-6 text-left text-danger text-sm" onClick={refresh}>
              {error} Tentar novamente
            </button>
          ) : !data ? (
            <p className="p-6 text-muted text-sm" role="status">
              Carregando conversas…
            </p>
          ) : threads.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center text-muted">
              <Inbox className="h-9 w-9 text-muted" />
              <p className="mt-2 text-sm text-copy">
                {search
                  ? 'Nenhuma conversa encontrada para esta busca.'
                  : EMPTY[category] || 'Nenhuma conversa neste filtro.'}
              </p>
              {!canManage && !search && category === 'replies' && (
                <Link href="/dashboard?primeiros=rascunho" className="btn secondary mt-4">
                  Preparar rascunho
                </Link>
              )}
            </div>
          ) : (
            <>
              {threads.map((t) => (
                <button
                  key={t.id}
                  aria-current={activeId === t.id}
                  data-unread={t.is_unread}
                  onClick={() => open(t)}
                  className="thread-row"
                >
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm thread-name">
                      {t.is_unread && <span className="unread-dot" aria-label="Não lida" role="img" />}
                      {t.contact_name || t.contact_email}
                    </span>
                    <time className="shrink-0 text-xs text-muted" dateTime={t.last_message_at}>
                      {when(t.last_message_at)}
                    </time>
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-copy">
                    {t.lead_company ? t.lead_company + ' · ' : ''}
                    {t.subject}
                  </span>
                  <span className="mt-1 line-clamp-2 text-xs text-muted">
                    {t.last_snippet || t.ai_summary}
                  </span>
                  <span className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
                    <span className="truncate">
                      {t.next_due_at
                        ? 'Retorno ' +
                          new Date(t.next_due_at).toLocaleString('pt-BR', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })
                        : client
                          ? t.mailbox_email
                          : t.client_name || t.mailbox_email}
                    </span>
                    {category !== 'sent' && <AiCategoryBadge category={t.ai_category} />}
                  </span>
                </button>
              ))}
              {next && (
                <button
                  className="w-full p-4 text-sm font-medium text-accent"
                  disabled={loadingMore}
                  onClick={loadMore}
                >
                  {loadingMore ? 'Carregando…' : 'Carregar mais'}
                </button>
              )}
            </>
          )}
        </div>

        <div className={`conversation ${showDetail ? 'flex' : 'hidden lg:flex'}`}>
          <button
            className="lg:hidden px-4 py-3 text-sm font-medium border-b border-line flex gap-2 items-center"
            onClick={() => setShowDetail(false)}
          >
            <ArrowLeft size={16} /> Conversas
          </button>
          {activeId ? (
            <Conversation
              key={activeId}
              activeId={activeId}
              clientId={active?.client_id}
              version={active?.last_message_at}
              recovery={recovery?.id === activeId ? recovery : null}
              clearRecovery={() => setRecovery(null)}
              loadThreads={refresh}
              close={() => {
                setActiveId('');
                setShowDetail(false);
              }}
            />
          ) : (
            <p className="m-auto p-6 text-sm text-muted">Selecione uma conversa para ler e responder.</p>
          )}
        </div>
      </div>
    </div>
  );
}
