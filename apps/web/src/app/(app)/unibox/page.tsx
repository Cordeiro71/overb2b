'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { Archive, ArrowLeft, Ban, Inbox, RefreshCw, Send, Sparkles, Wand2 } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { Outcome, request } from '@/components/commercial/common';
import { Returns } from './Returns';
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

interface ThreadDetail extends ThreadSummary {
  client_id: string | null;
  lead_company: string | null;
  lead_role: string | null;
}

interface MessageRow {
  historical?: boolean;
  id: string;
  direction: 'outbound' | 'inbound';
  from_email: string;
  to_email: string;
  subject: string;
  body_text: string;
  sent_at: string;
}

const FILTER_TABS = [
  { id: 'all', label: 'Todas' },
  { id: 'returns', label: 'Retornos' },
  { id: 'interested', label: 'Interessados' },
  { id: 'info_requested', label: 'Pediram informações' },
  { id: 'ooo', label: 'Ausente' },
  { id: 'not_interested', label: 'Sem interesse' },
  { id: 'unsubscribe', label: 'Opt-out' },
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
          <h1 className="page-title">Unibox</h1>
          <p className="text-sm text-muted">
            Consulte as respostas classificadas por IA e converse com seus leads.
          </p>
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

function Conversation({
  recovery,
  clearRecovery,
  activeId,
  loadThreads,
  close,
}: {
  recovery: { key: string; reason: string; review: boolean } | null;
  clearRecovery: () => void;
  activeId: string;
  loadThreads: () => Promise<void>;
  close: () => void;
}) {
  const [initialRecovery] = useState(recovery);
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [brief, setBrief] = useState<{
    draft?: string;
    reason: string;
    agenda?: string;
    fact?: string;
    risk: boolean;
  }>();
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/unibox/${activeId}`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then(async (d: { thread: ThreadDetail; messages: MessageRow[] }) => {
        const result = d.thread.client_id
          ? await request<{ brief: typeof brief }>(
              d.thread.client_id,
              undefined,
              'brief&thread=' + activeId + '&key=' + encodeURIComponent(initialRecovery?.key || ''),
              controller.signal,
            ).catch(() => undefined)
          : undefined;
        if (controller.signal.aborted) return;
        const b = result?.brief;
        setBrief(b);
        setDetail(d.thread);
        setMessages(d.messages);
        const name = d.thread.contact_name?.trim().split(/\s+/)[0];
        const intro = name ? `Olá, ${name}!` : 'Olá!';
        const opening =
          initialRecovery?.reason === 'proposal'
            ? 'Sobre a proposta que você pediu, podemos alinhar os detalhes?'
            : initialRecovery?.reason === 'return'
              ? 'Estou retomando nossa conversa. Este é um bom momento para falarmos?'
              : 'Podemos retomar nossa conversa? Qual seria o melhor próximo passo para você?';
        setReplyText(
          b?.risk
            ? ''
            : initialRecovery?.review || initialRecovery?.reason === 'commitment'
              ? intro + '\n\n' + opening
              : b?.draft || '',
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) setNotice('Não foi possível abrir esta conversa.');
      });
    return () => controller.abort();
  }, [activeId, initialRecovery]);

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!activeId || !replyText.trim()) return;
    setSending(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/unibox/${activeId}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bodyText: replyText, recoveryKey: recovery?.key }),
      });
      const data = (await res.json()) as { message?: MessageRow; simulated?: boolean; error?: string };
      if (!res.ok) {
        setNotice(`Erro: ${data.error || 'Falha ao enviar resposta'}`);
        return;
      }
      if (data.message) {
        setMessages((prev) => [...prev, data.message!]);
      }
      if (data.simulated) {
        setNotice('Simulação concluída. Nenhum e-mail foi enviado.');
        return;
      }
      setReplyText('');
      setBrief(undefined);
      clearRecovery();
      setNotice('Resposta enviada.');
      await loadThreads();
    } catch {
      setNotice('Falha de conexão. Tente novamente.');
    } finally {
      setSending(false);
    }
  }

  async function handleGenerateDraft() {
    if (!activeId) return;
    setDrafting(true);
    try {
      const res = await fetch(`/api/unibox/${activeId}/draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as {
        draft?: string;
        engine?: string;
        model?: string | null;
        provider?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setNotice(data.error || 'Não foi possível gerar o rascunho de IA.');
        return;
      }
      if (data.draft) {
        setReplyText(data.draft);
        setNotice(
          data.engine === 'overroi_vault'
            ? `Rascunho gerado via OverRoi ID (${data.provider || 'openrouter'} • ${data.model || 'modelo padrão'}).`
            : data.engine === 'env_fallback'
              ? `Rascunho gerado via reserva de IA (${data.model || 'modelo padrão'}).`
              : 'Rascunho gerado em modo heurístico (ative o Cofre de IA no OverRoi ID para respostas geradas por LLM).',
        );
      }
    } catch {
      setNotice('Falha de conexão. Tente novamente.');
    } finally {
      setDrafting(false);
    }
  }

  async function handleReclassify() {
    if (!activeId) return;
    setClassifying(true);
    try {
      const res = await fetch(`/api/unibox/${activeId}/classify`, { method: 'POST' });
      const data = (await res.json()) as {
        triage?: { category: string; summary: string; engine: string };
      };
      if (data.triage) {
        setNotice(`Reclassificado (${data.triage.engine}): ${data.triage.category}`);
        await loadThreads();
        const fresh = await fetch(`/api/unibox/${activeId}`).then((r) => r.json());
        setDetail(fresh.thread);
      }
    } catch {
      setNotice('Falha de conexão. Tente novamente.');
    } finally {
      setClassifying(false);
    }
  }

  async function handleOptOut() {
    if (!detail) return;
    if (!detail.client_id) {
      setNotice('Vincule a conversa a um cliente antes de bloquear o contato.');
      return;
    }
    const blocked = await fetch('/api/leads/suppression', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: detail.contact_email,
        clientId: detail.client_id,
        reason: 'unsubscribe',
      }),
    });
    if (!blocked.ok) {
      setNotice('Não foi possível bloquear o contato.');
      return;
    }
    await fetch(`/api/unibox/${detail.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aiCategory: 'unsubscribe', status: 'archived' }),
    });
    setNotice(`${detail.contact_email} adicionado à lista de supressão e arquivado.`);
    close();
    await loadThreads();
  }

  async function handleArchive() {
    if (!detail) return;
    await fetch(`/api/unibox/${detail.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'archived' }),
    });
    close();
    await loadThreads();
  }

  if (!detail)
    return (
      <p className="m-auto p-6 text-sm text-muted" role="status">
        {notice || 'Abrindo conversa…'}
      </p>
    );
  return (
    <>
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-ink">
              {detail.contact_name || detail.contact_email}
            </h2>
            <AiCategoryBadge category={detail.ai_category} />
          </div>
          <p className="mt-0.5 text-xs text-muted">
            {detail.contact_email}
            {detail.lead_company ? ` • ${detail.lead_company}` : ''}
            {detail.lead_role ? ` (${detail.lead_role})` : ''} • via{' '}
            <span className="font-medium text-copy">{detail.mailbox_email}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {detail.client_id && <Outcome client={detail.client_id} thread={detail.id} />}
          {detail.client_id && <Returns threadId={detail.id} refresh={loadThreads} />}
          <button
            disabled={classifying}
            onClick={handleReclassify}
            className="inline-flex items-center gap-1 border border-line px-2.5 py-1.5 text-xs font-medium text-copy hover:bg-canvas"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${classifying ? 'animate-spin' : ''}`} />
            Reclassificar
          </button>
          <button
            onClick={handleOptOut}
            className="inline-flex items-center gap-1 border border-line bg-negative px-2.5 py-1.5 text-xs font-medium text-danger hover:bg-negative"
          >
            <Ban className="h-3.5 w-3.5" /> Opt-out
          </button>
          <button
            onClick={handleArchive}
            className="inline-flex items-center gap-1 border border-line px-2.5 py-1.5 text-xs font-medium text-copy hover:bg-canvas"
          >
            <Archive className="h-3.5 w-3.5" /> Arquivar
          </button>
        </div>
      </div>

      {/* AI Summary Banner */}
      {detail.ai_summary && (
        <div className="flex items-center gap-2 border-b border-line bg-soft/50 px-6 py-2.5 text-xs text-ink">
          <Sparkles className="h-4 w-4 shrink-0 text-accent" />
          <span>
            <strong>Resumo IA:</strong> {detail.ai_summary}
          </span>
        </div>
      )}

      {/* Message Timeline */}
      <div className="flex-1 space-y-4 overflow-y-auto bg-canvas p-4 max-h-[380px]">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`sm:max-w-[90%] p-4 text-sm ${
              m.direction === 'outbound'
                ? 'ml-auto bg-soft border-l-2 border-ink'
                : 'mr-auto border border-line bg-white text-ink'
            }`}
          >
            <div
              className={`mb-1.5 flex flex-wrap items-center justify-between gap-1 text-[11px] ${
                m.direction === 'outbound' ? 'text-copy' : 'text-muted'
              }`}
            >
              <span className="font-medium">{m.from_email}</span>
              <span>
                {m.historical && 'Histórico · '}
                {new Date(m.sent_at).toLocaleString('pt-BR')}
              </span>
            </div>
            <pre className="whitespace-pre-wrap font-sans leading-relaxed">{m.body_text}</pre>
          </div>
        ))}
      </div>

      {/* Reply Composer */}
      <form onSubmit={handleSendReply} className="border-t border-line bg-white p-4 space-y-3">
        {recovery && (
          <p className="text-xs font-medium text-accent">
            Retomada ·{' '}
            {recovery.review
              ? 'Confira os enviados e o contexto antes de responder.'
              : 'Revise o rascunho antes de enviar.'}
          </p>
        )}
        {brief && (
          <div className="flex flex-wrap gap-2 items-center text-xs text-copy">
            <span>
              {brief.reason}
              {brief.fact ? ' · ' + brief.fact : ''}
            </span>
            {brief.agenda && !brief.risk && (
              <button
                type="button"
                className="text-accent font-medium"
                onClick={() =>
                  setReplyText((t) => (t.includes(brief.agenda!) ? t : t + '\n\n' + brief.agenda))
                }
              >
                Adicionar agenda
              </button>
            )}
          </div>
        )}
        {notice && (
          <div role="status" className="bg-soft px-3 py-2 text-xs font-medium text-copy">
            {notice}
          </div>
        )}
        <textarea
          rows={3}
          aria-label="Resposta"
          value={replyText}
          onChange={(e) => setReplyText(e.target.value)}
          placeholder="Escreva sua resposta…"
          className="w-full border border-rule p-3 text-sm focus:border-accent"
        />
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <button
            type="button"
            disabled={drafting}
            onClick={handleGenerateDraft}
            className="inline-flex items-center gap-1.5 border border-rule bg-soft px-3 py-2 text-xs font-semibold text-accent hover:bg-line disabled:opacity-60"
          >
            <Wand2 className="h-3.5 w-3.5" />
            {drafting ? 'Gerando rascunho...' : 'Rascunho com IA'}
          </button>
          <button
            type="submit"
            disabled={sending || !replyText.trim()}
            className="btn disabled:opacity-60"
          >
            <Send className="h-4 w-4" />
            {sending ? 'Enviando...' : 'Enviar resposta'}
          </button>
        </div>
      </form>
    </>
  );
}
