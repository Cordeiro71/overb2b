'use client';

import React, { useEffect, useState } from 'react';
import { Archive, Ban, MailOpen, RefreshCw, Send, Sparkles, Wand2 } from 'lucide-react';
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
  reply_to: string;
  mailbox_archived: boolean;
  status: string;
  meeting_due: string | null;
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

export function Conversation({
  clientId,
  version,
  recovery,
  clearRecovery,
  activeId,
  loadThreads,
  close,
}: {
  /** When known, the context is requested together with the messages instead of after them. */
  clientId?: string | null;
  /** Changes when a new message arrives in this conversation. */
  version?: string;
  recovery: { key: string; reason: string; review: boolean } | null;
  clearRecovery: () => void;
  activeId: string;
  loadThreads: () => Promise<void>;
  close: () => void;
}) {
  const timeline = React.useRef<HTMLDivElement>(null);
  const [initialRecovery] = useState(recovery);
  const [knownClient] = useState(clientId);
  const seen = React.useRef(version);
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  useEffect(() => {
    if (timeline.current) timeline.current.scrollTop = timeline.current.scrollHeight;
  }, [messages]);
  const [brief, setBrief] = useState<{
    draft?: string;
    reason: string;
    agenda?: string;
    fact?: string;
    risk: boolean;
  }>();
  const [replyText, setReplyText] = useState('');
  const edited = React.useRef(false);
  const ignoreBrief = React.useRef(false);
  const [booking, suggestBooking] = useState<string>();
  const [uncertain, check] = useState(false);
  const [sending, setSending] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!version || version === seen.current) return;
    const first = !seen.current;
    seen.current = version;
    if (first) return;
    // A message arrived while the conversation was open. Show it and keep what is being written.
    const controller = new AbortController();
    fetch(`/api/unibox/${activeId}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d || controller.signal.aborted) return;
        setDetail(d.thread);
        setMessages(d.messages);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [version, activeId]);
  useEffect(() => {
    const controller = new AbortController();
    const context = (client: string) =>
      request<{ brief: typeof brief }>(
        client,
        undefined,
        'brief&thread=' + activeId + '&key=' + encodeURIComponent(initialRecovery?.key || ''),
        controller.signal,
      ).catch(() => undefined);
    const early = knownClient ? context(knownClient) : undefined;
    fetch(`/api/unibox/${activeId}`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then(async (d: { thread: ThreadDetail; messages: MessageRow[] }) => {
        if (controller.signal.aborted) return;
        setDetail(d.thread);
        setMessages(d.messages);
        if (d.thread.meeting_due) suggestBooking(d.thread.meeting_due);
        const result = early
          ? await early
          : d.thread.client_id
            ? await context(d.thread.client_id)
            : undefined;
        if (controller.signal.aborted || ignoreBrief.current) return;
        const b = result?.brief;
        setBrief(b);
        if (edited.current) return;
        const name = d.thread.contact_name?.trim().split(/\s+/)[0];
        const intro = name ? `Olá, ${name}!` : 'Olá!';
        const opening =
          initialRecovery?.reason === 'proposal'
            ? 'Sobre a proposta que você pediu, podemos alinhar os detalhes?'
            : initialRecovery?.reason === 'return'
              ? 'Estou retomando nossa conversa. Este é um bom momento para falarmos?'
              : 'Podemos retomar nossa conversa? Qual seria o melhor próximo passo para você?';
        setReplyText(
          !b || b.risk || initialRecovery?.review
            ? ''
            : initialRecovery?.reason === 'commitment'
              ? intro + '\n\n' + opening
              : b?.draft || '',
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) setNotice('Não foi possível abrir esta conversa.');
      });
    return () => controller.abort();
  }, [activeId, initialRecovery, knownClient]);

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!activeId || !replyText.trim() || sending || uncertain) return;
    ignoreBrief.current = true;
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
        if (res.status >= 500) check(true);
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
      check(true);
      setNotice('Conexão interrompida. Confira o histórico antes de repetir.');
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
    ignoreBrief.current = true;
    setClassifying(true);
    try {
      const res = await fetch(`/api/unibox/${activeId}/classify`, { method: 'POST' });
      const data = (await res.json()) as {
        triage?: { category: string; summary: string; engine: string };
      };
      if (data.triage) {
        setDetail((prev) =>
          prev ? { ...prev, ai_category: data.triage!.category, ai_summary: data.triage!.summary } : prev,
        );
        if (['unsubscribe', 'bounce', 'not_interested'].includes(data.triage.category)) {
          setBrief(undefined);
          setReplyText('');
        }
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
    if (
      !window.confirm(
        'Descadastrar ' +
          detail.contact_email +
          ' de ' +
          detail.client_name +
          ' e arquivar esta conversa?',
      )
    )
      return;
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
    const saved = await fetch(`/api/unibox/${detail.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aiCategory: 'unsubscribe', status: 'archived' }),
    });
    if (!saved.ok) {
      setNotice('Contato bloqueado. Falha ao arquivar a conversa.');
      return;
    }
    setNotice(`${detail.contact_email} adicionado à lista de supressão e arquivado.`);
    close();
    await loadThreads();
  }

  async function handleArchive() {
    if (!detail) return;
    const archived = detail.status === 'archived';
    const saved = await fetch(`/api/unibox/${detail.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: archived ? 'open' : 'archived' }),
    });
    if (!saved.ok) {
      setNotice('Não foi possível mover a conversa.');
      return;
    }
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
        <div className="min-w-0 break-words">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-ink">
              {detail.contact_name || detail.contact_email}
            </h2>
            <AiCategoryBadge category={detail.ai_category} />
          </div>
          <p className="mt-0.5 text-xs text-muted">
            {detail.contact_email}
            {detail.lead_company ? ` • ${detail.lead_company}` : ''}
            {detail.lead_role ? ` (${detail.lead_role})` : ''} · via{' '}
            <span className="font-medium text-copy">{detail.mailbox_email}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {detail.client_id && (
            <Outcome
              client={detail.client_id}
              thread={detail.id}
              booking={booking}
              refresh={() => {
                suggestBooking(undefined);
                void loadThreads();
              }}
            />
          )}
          {detail.client_id && <Returns threadId={detail.id} refresh={loadThreads} />}
          <details className="conversation-actions">
            <summary className="cursor-pointer text-xs font-medium p-2">Mais ações</summary>
            <div className="flex gap-2 flex-wrap pt-2">
              {' '}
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
                <Ban className="h-3.5 w-3.5" /> Descadastrar
              </button>
              <button
                onClick={handleArchive}
                className="inline-flex items-center gap-1 border border-line px-2.5 py-1.5 text-xs font-medium text-copy hover:bg-canvas"
              >
                <Archive className="h-3.5 w-3.5" />{' '}
                {detail.status === 'archived' ? 'Reabrir' : 'Arquivar'}
              </button>
              <button
                onClick={async () => {
                  const saved = await fetch(`/api/unibox/${detail.id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ isUnread: true }),
                  }).catch(() => null);
                  if (!saved?.ok) return setNotice('Não foi possível marcar como não lida.');
                  close();
                  await loadThreads();
                }}
                className="inline-flex items-center gap-1 border border-line px-2.5 py-1.5 text-xs font-medium text-copy hover:bg-canvas"
              >
                <MailOpen className="h-3.5 w-3.5" /> Marcar como não lida
              </button>
            </div>
          </details>{' '}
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
      <div className="timeline flex-1 min-h-36 space-y-4 overflow-y-auto bg-canvas p-4" ref={timeline}>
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
                Adicionar link
              </button>
            )}
          </div>
        )}
        {detail.mailbox_archived && (
          <p className="text-xs text-warning">
            A caixa {detail.mailbox_email} foi removida. Conecte-a de novo em Envio para responder.
          </p>
        )}
        {detail.reply_to !== detail.contact_email.toLowerCase() && (
          <p className="text-xs text-copy">
            A resposta vai para <strong>{detail.reply_to}</strong>, quem escreveu por último.
          </p>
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
          onChange={(e) => {
            edited.current = true;
            setReplyText(e.target.value);
          }}
          placeholder="Escreva sua resposta…"
          className="w-full border border-rule p-3 text-sm focus:border-accent"
        />
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <button
            type="button"
            disabled={drafting || !brief || brief.risk}
            onClick={handleGenerateDraft}
            className="inline-flex items-center gap-1.5 border border-rule bg-soft px-3 py-2 text-xs font-semibold text-accent hover:bg-line disabled:opacity-60"
          >
            <Wand2 className="h-3.5 w-3.5" />
            {drafting ? 'Gerando rascunho...' : 'Rascunho com IA'}
          </button>
          {uncertain && (
            <button
              type="button"
              className="text-sm underline"
              onClick={() => {
                if (confirm('Conferiu a caixa de enviados e verificou que a resposta não saiu?'))
                  check(false);
              }}
            >
              Conferir tentativa
            </button>
          )}
          <button
            type="submit"
            disabled={
              uncertain ||
              sending ||
              detail.mailbox_archived ||
              !replyText.trim() ||
              ['bounce', 'unsubscribe', 'not_interested'].includes(detail.ai_category)
            }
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
