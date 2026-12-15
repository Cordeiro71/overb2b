'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Eye, Plus, Send, Sparkles, Trash2 } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { MailboxStatusBadge, MxBadge } from '@/components/ui';

interface StepDraft {
  stepOrder: number;
  delayDays: number;
  subjectTemplate: string;
  bodyTemplate: string;
  isReplyInThread: boolean;
}

interface MailboxOption {
  id: string;
  email: string;
  mx_group: string;
  status: string;
  daily_limit: number;
  client_id: string | null;
}

function previewSpintaxClient(template: string): string {
  const vars: Record<string, string> = {
    first_name: 'Rodrigo',
    nome: 'Rodrigo',
    company: 'Fintech Alpha',
    empresa: 'Fintech Alpha',
    role: 'CTO',
    cargo: 'CTO',
  };
  const withVars = template.replace(
    /\{\{\s*([a-zA-Z0-9_]+)(?:\s*\|\s*([^}]+))?\s*\}\}/g,
    (_m, k: string, fb?: string) => vars[k] || fb || '',
  );
  return withVars.replace(/(?<!\{)\{([^{}]+)\}(?!\})/g, (m, inner: string) => {
    if (!inner.includes('|')) return m;
    const parts = inner.split('|');
    return parts[Math.floor(Math.random() * parts.length)] || '';
  });
}

export default function NewCampaignPage() {
  const router = useRouter();
  const { clients, selectedClientId } = useClientScope();
  const [mailboxes, setMailboxes] = useState<MailboxOption[]>([]);

  const [clientId, setClientId] = useState(selectedClientId || '');
  const [name, setName] = useState('');
  const [mxRoutingEnabled, setMxRoutingEnabled] = useState(true);
  const [plainTextOnly, setPlainTextOnly] = useState(true);
  const [stopOnReply, setStopOnReply] = useState(true);
  const [stopOnDomainReply, setStopOnDomainReply] = useState(true);
  const [minDelayMinutes, setMinDelayMinutes] = useState(4);
  const [maxDelayMinutes, setMaxDelayMinutes] = useState(13);
  const [sendWindowStart, setSendWindowStart] = useState('08:30');
  const [sendWindowEnd, setSendWindowEnd] = useState('18:00');
  const [selectedMailboxes, setSelectedMailboxes] = useState<string[]>([]);
  const [autoEnrollValidLeads, setAutoEnrollValidLeads] = useState(true);
  const [activateImmediately, setActivateImmediately] = useState(true);

  const [steps, setSteps] = useState<StepDraft[]>([
    {
      stepOrder: 1,
      delayDays: 0,
      subjectTemplate: '{Dúvida rápida|Pergunta rápida} sobre {{company}}',
      bodyTemplate:
        '{Olá|Oi} {{first_name|tudo bem}},\n\nAcompanhei o trabalho da {{company}} e notei uma oportunidade clara de acelerar a aquisição B2B sem depender só de anúncios.\n\nFaz sentido trocarmos 10 minutos esta semana para eu te mostrar como funciona na prática?',
      isReplyInThread: true,
    },
    {
      stepOrder: 2,
      delayDays: 3,
      subjectTemplate: 'Dúvida rápida sobre {{company}}',
      bodyTemplate:
        '{{first_name}}, passando só para subir este e-mail.\n\nSe preferir, posso enviar um resumo de 1 página por aqui mesmo — faz sentido?',
      isReplyInThread: true,
    },
  ]);

  const [previewSeed, setPreviewSeed] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!clientId && clients[0]?.id) {
      setClientId(selectedClientId || clients[0].id);
    }
  }, [clients, selectedClientId, clientId]);

  useEffect(() => {
    fetch('/api/mailboxes')
      .then((r) => r.json())
      .then((d: { mailboxes: MailboxOption[] }) => {
        const list = d.mailboxes || [];
        setMailboxes(list);
        const readyIds = list
          .filter((m) => m.status === 'ready' || m.status === 'active')
          .map((m) => m.id);
        setSelectedMailboxes(readyIds);
      });
  }, []);

  function addStep() {
    setSteps((prev) => [
      ...prev,
      {
        stepOrder: prev.length + 1,
        delayDays: 4,
        subjectTemplate: prev[0]?.subjectTemplate || 'Follow-up',
        bodyTemplate:
          '{{first_name}}, prometo que é meu último contato por aqui. Se esse tema voltar para o radar da {{company}}, fico à disposição!',
        isReplyInThread: true,
      },
    ]);
  }

  function updateStep(index: number, patch: Partial<StepDraft>) {
    setSteps((prev) => prev.map((s, idx) => (idx === index ? { ...s, ...patch } : s)));
  }

  function removeStep(index: number) {
    if (steps.length <= 1) return;
    setSteps((prev) =>
      prev.filter((_, idx) => idx !== index).map((s, i) => ({ ...s, stepOrder: i + 1 })),
    );
  }

  function toggleMailbox(id: string) {
    setSelectedMailboxes((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!clientId) {
      setError('Selecione um cliente.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId,
          name,
          mxRoutingEnabled,
          plainTextOnly,
          stopOnReply,
          stopOnDomainReply,
          minDelayMinutes,
          maxDelayMinutes,
          sendWindowStart,
          sendWindowEnd,
          mailboxIds: selectedMailboxes,
          steps,
          autoEnrollValidLeads,
          activateImmediately,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Erro ao salvar campanha');
        return;
      }
      router.push('/campaigns');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center gap-3">
        <Link
          href="/campaigns"
          className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Nova Campanha B2B</h1>
          <p className="text-sm text-slate-500">
            Configure cadência com Spintax, variáveis dinâmicas, jitter e roteamento MX automático.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Basic & Deliverability Rules */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <h2 className="text-base font-semibold text-slate-900">1. Configuração & Entregabilidade</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Nome da Campanha *</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Outbound Diretores Comerciais — SP"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Cliente *</label>
              <select
                required
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">Selecione...</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Jitter Mín (min)</label>
              <input
                type="number"
                min={1}
                value={minDelayMinutes}
                onChange={(e) => setMinDelayMinutes(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Jitter Máx (min)</label>
              <input
                type="number"
                min={2}
                value={maxDelayMinutes}
                onChange={(e) => setMaxDelayMinutes(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Início Janela</label>
              <input
                type="time"
                value={sendWindowStart}
                onChange={(e) => setSendWindowStart(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Fim Janela</label>
              <input
                type="time"
                value={sendWindowEnd}
                onChange={(e) => setSendWindowEnd(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid gap-3 pt-1 sm:grid-cols-2">
            <label className="flex items-start gap-2.5 rounded-lg border border-indigo-100 bg-indigo-50/50 p-3 text-xs">
              <input
                type="checkbox"
                checked={mxRoutingEnabled}
                onChange={(e) => setMxRoutingEnabled(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <span className="font-semibold text-indigo-900">MX Routing (ESP Matching)</span>
                <p className="text-indigo-700/80">
                  Envia leads Outlook por caixas Microsoft 365 e leads Gmail por caixas Google.
                </p>
              </div>
            </label>
            <label className="flex items-start gap-2.5 rounded-lg border border-emerald-100 bg-emerald-50/50 p-3 text-xs">
              <input
                type="checkbox"
                checked={plainTextOnly}
                onChange={(e) => setPlainTextOnly(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <span className="font-semibold text-emerald-900">Modo Plain-Text Puro (Recomendado)</span>
                <p className="text-emerald-700/80">
                  Sem pixel de abertura e sem HTML pesado — máxima entrada na aba Principal.
                </p>
              </div>
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={stopOnReply}
                onChange={(e) => setStopOnReply(e.target.checked)}
              />
              Parar sequência automaticamente quando o lead responder
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={stopOnDomainReply}
                onChange={(e) => setStopOnDomainReply(e.target.checked)}
              />
              Pausar colegas da mesma empresa (domínio) quando alguém responder
            </label>
          </div>
        </div>

        {/* Mailbox Pool Selection */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            2. Pool de Caixas em Rotação ({selectedMailboxes.length} selecionadas)
          </h2>
          {mailboxes.length === 0 ? (
            <p className="text-xs text-amber-700">
              Você ainda não conectou nenhuma caixa postal. Conecte em Caixas & DNS.
            </p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {mailboxes.map((m) => (
                <label
                  key={m.id}
                  className={`flex cursor-pointer items-center justify-between rounded-lg border p-3 text-xs transition ${
                    selectedMailboxes.includes(m.id)
                      ? 'border-indigo-500 bg-indigo-50/40'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={selectedMailboxes.includes(m.id)}
                      onChange={() => toggleMailbox(m.id)}
                    />
                    <div>
                      <p className="font-semibold text-slate-900">{m.email}</p>
                      <p className="text-[11px] text-slate-500">Limite: {m.daily_limit}/dia</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <MxBadge provider={m.mx_group} />
                    <MailboxStatusBadge status={m.status} />
                  </div>
                </label>
              ))}
            </div>
          )}
        </div>

        {/* Multi-step Sequence Builder */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">3. Sequência de E-mails & Spintax</h2>
              <p className="text-xs text-slate-500">
                Use <code>{'{Opção A|Opção B}'}</code> para Spintax e{' '}
                <code>{'{{first_name}}'}</code>, <code>{'{{company}}'}</code>, <code>{'{{role}}'}</code>.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPreviewSeed((s) => s + 1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Eye className="h-3.5 w-3.5" /> Sortear Preview Spintax
              </button>
              <button
                type="button"
                onClick={addStep}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" /> Adicionar Follow-up
              </button>
            </div>
          </div>

          <div className="space-y-4" key={previewSeed}>
            {steps.map((step, idx) => (
              <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <span className="rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white">
                      Passo {step.stepOrder}
                    </span>
                    {idx > 0 && (
                      <label className="flex items-center gap-1.5 text-xs text-slate-700">
                        Esperar
                        <input
                          type="number"
                          min={1}
                          value={step.delayDays}
                          onChange={(e) => updateStep(idx, { delayDays: Number(e.target.value) })}
                          className="w-16 rounded border border-slate-300 bg-white px-2 py-1 text-center text-xs"
                        />
                        dia(s)
                      </label>
                    )}
                    {idx > 0 && (
                      <label className="flex items-center gap-1.5 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={step.isReplyInThread}
                          onChange={(e) => updateStep(idx, { isReplyInThread: e.target.checked })}
                        />
                        Responder na mesma thread (Re:)
                      </label>
                    )}
                  </div>
                  {steps.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeStep(idx)}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>

                <input
                  required
                  value={step.subjectTemplate}
                  onChange={(e) => updateStep(idx, { subjectTemplate: e.target.value })}
                  placeholder="Assunto do e-mail..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
                />

                <div className="grid gap-3 lg:grid-cols-2">
                  <textarea
                    required
                    rows={5}
                    value={step.bodyTemplate}
                    onChange={(e) => updateStep(idx, { bodyTemplate: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                  <div className="rounded-lg border border-dashed border-slate-300 bg-white p-3 text-xs text-slate-600">
                    <p className="mb-1.5 flex items-center gap-1 font-semibold text-indigo-700">
                      <Sparkles className="h-3.5 w-3.5" /> Preview Renderizado (Plain-Text)
                    </p>
                    <p className="mb-2 font-semibold text-slate-900">
                      Assunto: {previewSpintaxClient(step.subjectTemplate)}
                    </p>
                    <pre className="whitespace-pre-wrap font-sans leading-relaxed text-slate-700">
                      {previewSpintaxClient(step.bodyTemplate)}
                    </pre>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Submit bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap gap-5 text-xs font-medium text-slate-700">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={autoEnrollValidLeads}
                onChange={(e) => setAutoEnrollValidLeads(e.target.checked)}
              />
              Inscrever automaticamente todos os leads válidos do cliente
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={activateImmediately}
                onChange={(e) => setActivateImmediately(e.target.checked)}
              />
              Ativar campanha imediatamente
            </label>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            <Send className="h-4 w-4" />
            {saving ? 'Criando...' : 'Criar Campanha'}
          </button>
        </div>
      </form>
    </div>
  );
}
