'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { MailboxStatusBadge, MxBadge } from '@/components/ui';
import { DomainCheck } from '@/components/DomainCheck';
import { useData } from '@/lib/data';
import { campaignMailboxUrl, campaignPollInterval, type DomainStatus } from '@/lib/domain-status';

import { MessageEditor } from '@/components/MessageEditor';

interface StepDraft {
  stepOrder: number;
  delayDays: number;
  subjectTemplate: string;
  bodyTemplate: string;
  isReplyInThread: boolean;
}

interface MailboxOption extends DomainStatus {
  id: string;
  email: string;
  mx_group: string;
  status: string;
  daily_limit: number;
  client_id: string | null;
}

export default function NewCampaignPage() {
  const router = useRouter();
  const { clients, selectedClientId, setSelectedClientId, canManage } = useClientScope();

  const [clientId, setClientId] = useState(selectedClientId || '');
  const { data, error: mailboxError, reload } = useData<{ mailboxes: MailboxOption[] }>(
    campaignMailboxUrl(clientId),
    { every: campaignPollInterval },
  );
  const [name, setName] = useState('');
  const [mxRoutingEnabled, setMxRoutingEnabled] = useState(true);
  const [plainTextOnly, setPlainTextOnly] = useState(true);
  const [minDelayMinutes, setMinDelayMinutes] = useState(4);
  const [maxDelayMinutes, setMaxDelayMinutes] = useState(13);
  const [sendWindowStart, setSendWindowStart] = useState('08:30');
  const [sendWindowEnd, setSendWindowEnd] = useState('18:00');
  const [selectedMailboxes, setSelectedMailboxes] = useState<string[]>([]);
  const [goal, setGoal] = useState(false),
    [target, setTarget] = useState(12),
    [days, setDays] = useState(20),
    [positive, setPositive] = useState(3);
  const [history, setHistory] = useState<{ resumed: number; positive: number }>();
  const pool = data?.mailboxes ?? [];
  const capacity = pool
    .filter((m) => selectedMailboxes.includes(m.id))
    .reduce((n, m) => n + m.daily_limit, 0);
  const companies =
    positive > 0 ? Math.ceil((Math.ceil(Math.ceil(target / 0.75) / 0.5) * 100) / positive) : 0;
  const volume = Math.ceil(companies * 2.5);
  const [stage, next] = useState(0);
  const [openDelivery, delivery] = useState(false);

  const [steps, setSteps] = useState<StepDraft[]>([
    {
      stepOrder: 1,
      delayDays: 0,
      subjectTemplate: '',
      bodyTemplate: '',
      isReplyInThread: true,
    },
  ]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setClientId(selectedClientId);
    next(0);
  }, [selectedClientId]);
  useEffect(() => {
    setSelectedMailboxes([]);
    setHistory(undefined);
    setPositive(3);
    delivery(false);
    setError('');
    const ac = new AbortController();
    if (clientId)
      fetch('/api/commercial?view=results&client=' + clientId, { signal: ac.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!ac.signal.aborted && d) setHistory(d);
        })
        .catch(() => {});
    return () => ac.abort();
  }, [clientId]);
  useEffect(() => {
    if (!data) return;
    const eligible = data.mailboxes.filter((m) => ['ready', 'active'].includes(m.status));
    setSelectedMailboxes((ids) => ids.filter((id) => eligible.some((m) => m.id === id)));
  }, [data]);
  function addStep() {
    setSteps((prev) => [
      ...prev,
      {
        stepOrder: prev.length + 1,
        delayDays: 4,
        subjectTemplate: prev[0]?.subjectTemplate || 'Follow-up',
        bodyTemplate: '',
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
    setSelectedMailboxes((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!clientId) {
      setError('Selecione um cliente.');
      return;
    }
    if (!stage) {
      next(1);
      window.scrollTo(0, 0);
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
          stopOnReply: true,
          stopOnDomainReply: true,
          minDelayMinutes,
          maxDelayMinutes,
          sendWindowStart,
          sendWindowEnd,
          mailboxIds: selectedMailboxes,
          steps,
          goal: goal ? { target, days, positive } : undefined,
        }),
      });
      const data = (await res.json()) as { error?: string; campaignId?: string };
      if (!res.ok) {
        setError(data.error || 'Erro ao salvar campanha');
        return;
      }
      setSelectedClientId(clientId);
      router.push('/campaigns/' + data.campaignId);
    } catch {
      setError('Falha ao salvar. Confira a lista antes de repetir.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center gap-3">
        <Link
          href="/campaigns"
          aria-label="Voltar às campanhas"
          className="border border-line bg-white p-2 text-copy hover:bg-canvas"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div>
          <h1 className="page-title">Nova campanha</h1>
          <p className="text-sm text-muted">
            {stage ? 'Mensagem e entrega' : 'Objetivo e público'} · Rascunho
          </p>
        </div>
      </div>

      {error && (
        <div className="border border-line bg-negative px-4 py-3 text-sm text-danger">{error}</div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {stage === 0 ? (
          <>
            <div className="sheet space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="nome-da-campanha"
                    className="mb-1 block text-xs font-semibold text-copy"
                  >
                    Nome da campanha *
                  </label>
                  <input
                    id="nome-da-campanha"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex: Outbound Diretores Comerciais — SP"
                    className="w-full border border-rule px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="cliente" className="mb-1 block text-xs font-semibold text-copy">
                    Cliente *
                  </label>
                  <select
                    id="cliente"
                    required
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    className="w-full border border-rule px-3 py-2 text-sm"
                  >
                    <option value="">Selecione...</option>
                    {clients
                      .filter((c) => c.status === 'active')
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <label className="block text-sm">
                <input type="checkbox" checked={goal} onChange={(e) => setGoal(e.target.checked)} />{' '}
                Planejar por meta de reuniões
              </label>
              {goal && (
                <div className="space-y-4 text-sm">
                  <div className="grid grid-cols-2 gap-4">
                    <label>
                      Reuniões qualificadas
                      <input
                        className="entry-input"
                        type="number"
                        min={1}
                        max={999}
                        required
                        value={target || ''}
                        onChange={(e) => setTarget(+e.target.value)}
                      />
                    </label>
                    <label>
                      Dias de envio
                      <input
                        className="entry-input"
                        type="number"
                        min={1}
                        max={365}
                        required
                        value={days || ''}
                        onChange={(e) => setDays(+e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="bg-soft p-4 space-y-2">
                    <strong>
                      {companies.toLocaleString('pt-BR')} empresas · {volume.toLocaleString('pt-BR')}{' '}
                      mensagens
                    </strong>
                    <p>
                      Simulação com {positive}% de respostas positivas, 50% de agendamento, 75% de
                      qualificação e 2,5 mensagens por empresa.
                    </p>
                    {days > 0 && (
                      <p>
                        {Math.ceil(volume / (25 * days))} caixas a 25 envios livres por dia.{' '}
                        {capacity > 0 &&
                          'Limite das selecionadas em ' +
                            days +
                            ' dias · ' +
                            capacity * days +
                            ' mensagens, antes de outras campanhas.'}
                      </p>
                    )}
                    <details>
                      <summary>Ajustar taxa de resposta</summary>
                      <label>
                        Respostas positivas (%)
                        <input
                          className="entry-input"
                          required
                          type="number"
                          min=".01"
                          max="100"
                          step=".01"
                          value={positive || ''}
                          onChange={(e) => setPositive(+e.target.value)}
                        />
                      </label>
                      {history && (
                        <p className="mt-2">
                          Recuperação nos últimos 90 dias · {history.positive} de {history.resumed}{' '}
                          empresas com janela completa.{' '}
                          {history.resumed >= 20 && history.positive > 0 ? (
                            <button
                              type="button"
                              className="text-accent"
                              onClick={() =>
                                setPositive(
                                  Number(((100 * history.positive) / history.resumed).toFixed(2)),
                                )
                              }
                            >
                              Usar taxa para retomada
                            </button>
                          ) : (
                            'Amostra insuficiente para sugerir uma taxa.'
                          )}
                        </p>
                      )}
                    </details>
                  </div>
                </div>
              )}
            </div>
            {/* Mailbox Pool Selection */}
            <div className="sheet space-y-3">
              <h2 className="text-base font-semibold text-ink">
                Caixas de envio ({selectedMailboxes.length} selecionadas)
              </h2>
              {!clientId ? (
                <p className="text-xs text-muted">Escolha o cliente para ver as caixas disponíveis.</p>
              ) : mailboxError ? (
                <p role="alert" className="text-xs text-danger">
                  {mailboxError}{' '}
                  <button type="button" onClick={reload} className="underline">Tentar novamente</button>
                </p>
              ) : !data ? (
                <p role="status" className="text-xs text-muted">Consultando caixas…</p>
              ) : pool.length === 0 ? (
                <p role="status" className="text-xs text-copy">
                  Este cliente ainda não tem uma caixa. Você pode preparar a mensagem enquanto isso.{' '}
                  {canManage && (
                    <Link className="text-accent underline" target="_blank" rel="noopener"
                      href={'/mailboxes?connect=1&clientId=' + encodeURIComponent(clientId)}>
                      Conectar caixa em Envio (nova aba)
                    </Link>
                  )}
                </p>
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {pool.map((m) => (
                    <label
                      key={m.id}
                      className={`flex flex-wrap gap-2 cursor-pointer items-center justify-between border p-3 text-xs transition ${
                        selectedMailboxes.includes(m.id)
                          ? 'border-accent bg-soft/40'
                          : 'border-line hover:bg-canvas'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          disabled={!['ready', 'active'].includes(m.status)}
                          checked={selectedMailboxes.includes(m.id)}
                          onChange={() => toggleMailbox(m.id)}
                        />
                        <div>
                          <p className="font-semibold text-ink">
                            {m.email}
                            {m.client_id === null ? ' · Compartilhada' : ''}
                          </p>
                          <p className="text-[11px] text-muted">Limite: {m.daily_limit}/dia</p>
                          <DomainCheck box={m} />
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

            <p className="text-sm text-copy">
              Você escolherá os contatos elegíveis na revisão. Salvar o rascunho não inicia envios.
            </p>
            <button className="btn">Escrever mensagem</button>
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-4 items-center text-sm">
              <button type="button" className="text-accent" onClick={() => next(0)}>
                Editar objetivo e caixas
              </button>
              <b>
                {clients.find((c) => c.id === clientId)?.name} · {name}
              </b>
            </div>
            {/* Multi-step Sequence Builder */}
            <div className="sheet space-y-4">
              <div className="flex flex-wrap gap-4 items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-ink">Sequência de e-mails</h2>
                </div>
                <div>
                  <button type="button" onClick={addStep} className="btn secondary">
                    <Plus className="h-3.5 w-3.5" /> Adicionar etapa
                  </button>
                </div>
              </div>

              <div className="space-y-4">
                {steps.map((step, idx) => (
                  <div key={idx} className="border border-line bg-canvas/50 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="bg-ink px-2.5 py-1 text-xs font-bold text-white">
                          Passo {step.stepOrder}
                        </span>
                        {idx > 0 && (
                          <label className="flex items-center gap-1.5 text-xs text-copy">
                            Esperar
                            <input
                              type="number"
                              min={1}
                              value={step.delayDays}
                              onChange={(e) => updateStep(idx, { delayDays: Number(e.target.value) })}
                              className="w-16 border border-rule bg-white px-2 py-1 text-center text-xs"
                            />
                            dia(s)
                          </label>
                        )}
                        {idx > 0 && (
                          <label className="flex items-center gap-1.5 text-xs text-copy">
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
                          aria-label={`Excluir passo ${idx + 1}`}
                          onClick={() => removeStep(idx)}
                          className="text-muted hover:text-danger"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    <MessageEditor
                      step={idx + 1}
                      subject={step.subjectTemplate}
                      body={step.bodyTemplate}
                      change={(subjectTemplate, bodyTemplate) =>
                        updateStep(idx, { subjectTemplate, bodyTemplate })
                      }
                    />
                  </div>
                ))}
              </div>
            </div>

            <details
              open={openDelivery}
              onToggle={(e) => delivery(e.currentTarget.open)}
              className="sheet text-sm"
            >
              <summary>
                Entrega · {sendWindowStart}–{sendWindowEnd} · intervalo de {minDelayMinutes} a{' '}
                {maxDelayMinutes} min
              </summary>
              <div className="space-y-4 mt-4">
                <div className="grid gap-4 grid-cols-2 md:grid-cols-4">
                  <div>
                    <label
                      htmlFor="intervalo-min-min"
                      className="mb-1 block text-xs font-semibold text-copy"
                    >
                      Intervalo mín. (min)
                    </label>
                    <input
                      id="intervalo-min-min"
                      type="number"
                      min={1}
                      value={minDelayMinutes}
                      onChange={(e) => setMinDelayMinutes(Number(e.target.value))}
                      className="w-full border border-rule px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="intervalo-max-min"
                      className="mb-1 block text-xs font-semibold text-copy"
                    >
                      Intervalo máx. (min)
                    </label>
                    <input
                      id="intervalo-max-min"
                      type="number"
                      min={2}
                      value={maxDelayMinutes}
                      onChange={(e) => setMaxDelayMinutes(Number(e.target.value))}
                      className="w-full border border-rule px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="inicio-dos-envios"
                      className="mb-1 block text-xs font-semibold text-copy"
                    >
                      Início dos envios
                    </label>
                    <input
                      id="inicio-dos-envios"
                      type="time"
                      value={sendWindowStart}
                      onChange={(e) => setSendWindowStart(e.target.value)}
                      className="w-full border border-rule px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="fim-dos-envios"
                      className="mb-1 block text-xs font-semibold text-copy"
                    >
                      Fim dos envios
                    </label>
                    <input
                      id="fim-dos-envios"
                      type="time"
                      value={sendWindowEnd}
                      onChange={(e) => setSendWindowEnd(e.target.value)}
                      className="w-full border border-rule px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div className="grid gap-3 pt-1 sm:grid-cols-2">
                  <label className="flex items-start gap-2.5 border border-line bg-soft/50 p-3 text-xs">
                    <input
                      type="checkbox"
                      checked={mxRoutingEnabled}
                      onChange={(e) => setMxRoutingEnabled(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <span className="font-semibold text-ink">Escolher caixa pelo provedor</span>
                      <p className="text-copy">
                        Envia leads Outlook por caixas Microsoft 365 e leads Gmail por caixas Google.
                      </p>
                    </div>
                  </label>
                  <label className="flex items-start gap-2.5 border border-line bg-soft/50 p-3 text-xs">
                    <input
                      type="checkbox"
                      checked={plainTextOnly}
                      onChange={(e) => setPlainTextOnly(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <span className="font-semibold text-accent">Usar texto simples</span>
                      <p className="text-copy">Sem HTML ou pixel de abertura.</p>
                    </div>
                  </label>
                  <p className="text-xs text-muted">
                    Uma resposta pausa a prospecção do contato e dos colegas vinculados à mesma raiz de
                    CNPJ.
                  </p>
                </div>
              </div>
            </details>
            <button className="btn" disabled={saving}>
              {saving ? 'Salvando…' : 'Salvar rascunho'}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
