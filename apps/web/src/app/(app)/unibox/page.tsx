'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { ArrowLeft, Inbox } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';

import { Conversation } from './Conversation';
import { AiCategoryBadge } from '@/components/ui';

interface ThreadSummary {
  id: string;
  client_name: string | null;
  mailbox_email: string;
  contact_email: string;
  contact_name: string | null;
  subject: string;
  ai_category: string;
  ai_confidence: string | null;
  ai_summary: string | null;
  ai_suggested_reply: string | null;
  is_unread: boolean;
  last_snippet: string | null;
  last_message_at: string;
  next_due_at: string | null;
}

const FILTER_TABS = [
  { id: 'all', label: 'Todas' },
  { id: 'returns', label: 'Retornos' },
  { id: 'interested', label: 'Interessados' },
  { id: 'info_requested', label: 'Pediram informações' },
  { id: 'ooo', label: 'Ausente' },
  { id: 'not_interested', label: 'Sem interesse' },
  { id: 'unsubscribe', label: 'Descadastrados' },
];

export default function UniboxPage() {
  const { selectedClientId } = useClientScope();
  const [category, setCategory] = useState('all');
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [recovery, setRecovery] = useState<{
    id: string;
    key: string;
    reason: string;
    review: boolean;
  } | null>(null);
  const request = React.useRef<AbortController | null>(null);

  const loadThreads = useCallback(
    async (reset = false) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      const qs = new URLSearchParams();
      const url = new URL(window.location.href);
      const target = url.searchParams.get('threadId');
      if (target) qs.set('threadId', target);
      if (selectedClientId) qs.set('clientId', selectedClientId);
      if (category !== 'all') qs.set('category', category);
      if (reset) {
        setLoading(true);
        setShowDetail(false);
        setActiveId(null);
      }
      setFailed(false);
      try {
        const response = await fetch(`/api/unibox?${qs}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const { threads: list } = (await response.json()) as { threads: ThreadSummary[] };
        if (controller.signal.aborted) return;
        setThreads(list);
        if (target) {
          const key = url.searchParams.get('recovery');
          if (key)
            setRecovery({
              id: target,
              key,
              reason: url.searchParams.get('reason') || '',
              review: url.searchParams.has('review'),
            });
          for (const param of ['recovery', 'reason', 'review']) url.searchParams.delete(param);
          url.searchParams.delete('threadId');
          window.history.replaceState(null, '', url);
        }
        const linked = list.find((t) => t.id === target);
        if (target && !linked) {
          setActiveId(null);
          setFailed(true);
          return;
        }
        if (linked) setShowDetail(true);
        setActiveId((id) => linked?.id ?? list.find((t) => t.id === id)?.id ?? list[0]?.id ?? null);
        if (!list.length) setShowDetail(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [selectedClientId, category],
  );

  useEffect(() => {
    loadThreads(true);
    return () => request.current?.abort();
  }, [loadThreads]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="page-title">Conversas</h1>
        </div>
        <div className="filters">
          {FILTER_TABS.map((tab) => (
            <button key={tab.id} aria-pressed={category === tab.id} onClick={() => setCategory(tab.id)}>
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="inbox">
        {/* Thread List */}
        <div className={`thread-list divide-y divide-line ${showDetail ? 'hidden lg:block' : ''}`}>
          {loading ? (
            <p className="p-6 text-muted text-sm" role="status">
              Carregando conversas…
            </p>
          ) : failed ? (
            <button className="p-6 text-danger text-sm" onClick={() => loadThreads()}>
              Falha ao carregar. Tentar novamente
            </button>
          ) : threads.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center text-muted">
              <Inbox className="h-9 w-9 text-muted" />
              <p className="mt-2 text-sm font-medium text-copy">Nenhuma conversa neste filtro</p>
            </div>
          ) : (
            threads.map((t) => (
              <button
                key={t.id}
                aria-current={activeId === t.id}
                onClick={() => {
                  setActiveId(t.id);
                  setShowDetail(true);
                }}
                className={`w-full p-4 text-left transition ${
                  activeId === t.id ? 'bg-soft border-l-2 border-l-accent' : 'hover:bg-canvas'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold text-ink">
                    {t.contact_name || t.contact_email}
                  </span>
                  <AiCategoryBadge category={t.ai_category} />
                </div>
                <p className="mt-0.5 truncate text-xs font-medium text-copy">{t.subject}</p>
                <p className="mt-1 line-clamp-2 text-xs text-muted">{t.ai_summary || t.last_snippet}</p>
                {t.next_due_at && (
                  <p className="mt-1 text-xs text-accent">
                    Retorno ·{' '}
                    {new Date(t.next_due_at).toLocaleString('pt-BR', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </p>
                )}
                <div className="mt-2 flex items-center justify-between text-[11px] text-muted">
                  <span>{t.client_name || t.mailbox_email}</span>
                  <span>{new Date(t.last_message_at).toLocaleDateString('pt-BR')}</span>
                </div>
              </button>
            ))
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
              recovery={recovery?.id === activeId ? recovery : null}
              clearRecovery={() => setRecovery(null)}
              loadThreads={loadThreads}
              close={() => {
                setActiveId(null);
                setShowDetail(false);
              }}
            />
          ) : (
            <p className="m-auto text-sm text-muted">
              {loading ? 'Carregando…' : 'Selecione uma conversa para responder.'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
