'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  Archive,
  Ban,
  Inbox,
  RefreshCw,
  Send,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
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
}

interface ThreadDetail extends ThreadSummary {
  lead_company: string | null;
  lead_role: string | null;
}

interface MessageRow {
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
  { id: 'interested', label: 'Interessados' },
  { id: 'info_requested', label: 'Pediu Info' },
  { id: 'ooo', label: 'Ausente' },
  { id: 'not_interested', label: 'Sem Interesse' },
  { id: 'unsubscribe', label: 'Opt-out' },
];

export default function UniboxPage() {
  const { selectedClientId } = useClientScope();
  const [category, setCategory] = useState('all');
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadThreads = useCallback(async () => {
    const qs = new URLSearchParams();
    if (selectedClientId) qs.set('clientId', selectedClientId);
    if (category !== 'all') qs.set('category', category);
    const res = await fetch(`/api/unibox?${qs.toString()}`);
    const data = (await res.json()) as { threads: ThreadSummary[] };
    const list = data.threads || [];
    setThreads(list);
    if (!activeId && list[0]) {
      setActiveId(list[0].id);
    }
  }, [selectedClientId, category, activeId]);

  useEffect(() => {
    loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    if (!activeId) return;
    fetch(`/api/unibox/${activeId}`)
      .then((r) => r.json())
      .then((d: { thread: ThreadDetail; messages: MessageRow[] }) => {
        setDetail(d.thread || null);
        setMessages(d.messages || []);
        setReplyText(d.thread?.ai_suggested_reply || '');
        setNotice(null);
      });
  }, [activeId]);

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!activeId || !replyText.trim()) return;
    setSending(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/unibox/${activeId}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bodyText: replyText }),
      });
      const data = (await res.json()) as { message?: MessageRow; simulated?: boolean; error?: string };
      if (!res.ok) {
        setNotice(`Erro: ${data.error || 'Falha ao enviar resposta'}`);
        return;
      }
      if (data.message) {
        setMessages((prev) => [...prev, data.message!]);
      }
      setReplyText('');
      setNotice(
        data.simulated
          ? 'Resposta salva em Modo Simulação (DRY_RUN_MODE=true).'
          : 'Resposta enviada na mesma thread preservando headers RFC!',
      );
      await loadThreads();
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
    } finally {
      setClassifying(false);
    }
  }

  async function handleOptOut() {
    if (!detail) return;
    await fetch('/api/leads/suppression', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: detail.contact_email, reason: 'unsubscribe' }),
    });
    await fetch(`/api/unibox/${detail.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aiCategory: 'unsubscribe', status: 'archived' }),
    });
    setNotice(`${detail.contact_email} adicionado à lista de supressão e arquivado.`);
    setActiveId(null);
    setDetail(null);
    await loadThreads();
  }

  async function handleArchive() {
    if (!detail) return;
    await fetch(`/api/unibox/${detail.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'archived' }),
    });
    setActiveId(null);
    setDetail(null);
    await loadThreads();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Unibox Centralizada com Triagem IA
          </h1>
          <p className="text-sm text-slate-500">
            Responda leads de todos os clientes e caixas em um só lugar, com classificação automática Gemini.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setCategory(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                category === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid min-h-[640px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs lg:grid-cols-12">
        {/* Thread List */}
        <div className="border-r border-slate-200 lg:col-span-4 overflow-y-auto max-h-[720px] divide-y divide-slate-100">
          {threads.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center text-slate-400">
              <Inbox className="h-9 w-9 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-600">Nenhuma conversa neste filtro</p>
            </div>
          ) : (
            threads.map((t) => (
              <button
                key={t.id}
                onClick={() => setActiveId(t.id)}
                className={`w-full p-4 text-left transition ${
                  activeId === t.id ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold text-slate-900">
                    {t.contact_name || t.contact_email}
                  </span>
                  <AiCategoryBadge category={t.ai_category} />
                </div>
                <p className="mt-0.5 truncate text-xs font-medium text-slate-700">{t.subject}</p>
                <p className="mt-1 line-clamp-2 text-xs text-slate-500">
                  {t.ai_summary || t.last_snippet}
                </p>
                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                  <span>{t.client_name || t.mailbox_email}</span>
                  <span>{new Date(t.last_message_at).toLocaleDateString('pt-BR')}</span>
                </div>
              </button>
            ))
          )}
        </div>

        {/* Active Thread Detail */}
        <div className="flex flex-col lg:col-span-8">
          {!detail ? (
            <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
              Selecione uma conversa à esquerda para visualizar e responder.
            </div>
          ) : (
            <>
              {/* Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-6 py-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold text-slate-900">
                      {detail.contact_name || detail.contact_email}
                    </h2>
                    <AiCategoryBadge category={detail.ai_category} />
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {detail.contact_email}
                    {detail.lead_company ? ` • ${detail.lead_company}` : ''}
                    {detail.lead_role ? ` (${detail.lead_role})` : ''} • via{' '}
                    <span className="font-medium text-slate-700">{detail.mailbox_email}</span>
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    disabled={classifying}
                    onClick={handleReclassify}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${classifying ? 'animate-spin' : ''}`} />
                    IA
                  </button>
                  <button
                    onClick={handleOptOut}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
                  >
                    <Ban className="h-3.5 w-3.5" /> Opt-out
                  </button>
                  <button
                    onClick={handleArchive}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    <Archive className="h-3.5 w-3.5" /> Arquivar
                  </button>
                </div>
              </div>

              {/* AI Summary Banner */}
              {detail.ai_summary && (
                <div className="flex items-center gap-2 border-b border-indigo-100 bg-indigo-50/50 px-6 py-2.5 text-xs text-indigo-900">
                  <Sparkles className="h-4 w-4 shrink-0 text-indigo-600" />
                  <span>
                    <strong>Resumo IA:</strong> {detail.ai_summary}
                  </span>
                </div>
              )}

              {/* Message Timeline */}
              <div className="flex-1 space-y-4 overflow-y-auto bg-slate-50/60 p-6 max-h-[380px]">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`max-w-[85%] rounded-2xl p-4 text-sm shadow-xs ${
                      m.direction === 'outbound'
                        ? 'ml-auto bg-indigo-600 text-white'
                        : 'mr-auto border border-slate-200 bg-white text-slate-800'
                    }`}
                  >
                    <div
                      className={`mb-1.5 flex items-center justify-between gap-4 text-[11px] ${
                        m.direction === 'outbound' ? 'text-indigo-100' : 'text-slate-400'
                      }`}
                    >
                      <span className="font-medium">{m.from_email}</span>
                      <span>{new Date(m.sent_at).toLocaleString('pt-BR')}</span>
                    </div>
                    <pre className="whitespace-pre-wrap font-sans leading-relaxed">
                      {m.body_text}
                    </pre>
                  </div>
                ))}
              </div>

              {/* Reply Composer */}
              <form onSubmit={handleSendReply} className="border-t border-slate-200 bg-white p-4 space-y-3">
                {notice && (
                  <div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                    {notice}
                  </div>
                )}
                <textarea
                  rows={4}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Escreva sua resposta em texto puro (plain-text)..."
                  className="w-full rounded-xl border border-slate-300 p-3 text-sm focus:border-indigo-500 focus:outline-none"
                />
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    disabled={drafting}
                    onClick={handleGenerateDraft}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    {drafting ? 'Gerando rascunho...' : 'Gerar Rascunho IA'}
                  </button>
                  <button
                    type="submit"
                    disabled={sending || !replyText.trim()}
                    className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" />
                    {sending ? 'Enviando...' : 'Enviar na Thread'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
