'use client';

import Link from 'next/link';
import { Pending } from './Pending';
import { SendingNav } from '@/components/SectionNav';

import React, { useEffect, useState } from 'react';
import { send, sources, useData } from '@/lib/data';
import { DomainCheck } from '@/components/DomainCheck';
import { waitingForDns } from '@/lib/domain-status';
import { mailboxPlanNotice, type MailboxPlan } from '@/lib/mailbox-plan';
import { EditMailbox, Unconfirmed } from './Edit';
import {
  CheckCircle2,
  Flame,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wifi,
} from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { MailboxStatusBadge, Modal, MxBadge } from '@/components/ui';

interface MailboxRow {
  id: string;
  client_id: string | null;
  client_name: string | null;
  email: string;
  domain: string;
  display_name: string;
  provider: string;
  mx_group: string;
  daily_limit: number;
  sent_today: number;
  sent_total: number;
  bounced_total: number;
  bounce_rate: string;
  status: string;
  warmup_enabled: boolean;
  warmup_mode: string;
  warmup_started_at: string;
  warmup_daily_target: number;
  warmup_sent_today: number;
  warmup_score: string;
  dns_score: number;
  dns_checked_at: string | null;
  dns_health: {
    nextCheckAt?: string | null;
    spf?: { ok: boolean; record?: string | null };
    dkim?: { ok: boolean; selectorFound?: string | null };
    dmarc?: { ok: boolean; policy?: string };
    mx?: { ok: boolean; primaryHost?: string | null };
    recommendations?: string[];
  };
  last_error: string | null;
  managed: boolean;
  purchased: boolean;
  unconfirmed: number;
}

const SMTP_PRESETS = {
  google: {
    provider: 'google',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
    dailyLimit: 30,
  },
  microsoft: {
    provider: 'microsoft',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    imapSecure: true,
    dailyLimit: 25,
  },
  smtp: {
    provider: 'smtp',
    smtpHost: '',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: '',
    imapPort: 993,
    imapSecure: true,
    dailyLimit: 20,
  },
} as const;

export default function MailboxesPage() {
  const { clients, selectedClientId, setSelectedClientId, canManage, ready } = useClientScope();
  const {
    data,
    error,
    reload: load,
  } = useData<{ mailboxes: MailboxRow[]; store: boolean; managedWarmup: boolean }>(
    sources.mailboxes(selectedClientId),
    { every: (value) => value?.mailboxes.some(waitingForDns) ? 30_000 : 60_000 },
  );
  const mailboxes = data?.mailboxes || [];
  const [editing, edit] = useState<MailboxRow>();
  const [planUrl, setPlanUrl] = useState('/api/plan');
  const { data: plan, error: planError } = useData<MailboxPlan>(canManage ? planUrl : null);
  const refreshPlan = () => setPlanUrl('/api/plan?fresh=' + Date.now());
  const checkingPlan = !plan && !planError;
  const notice = mailboxPlanNotice(plan);
  const planWarning = notice && (
    <div className="flex flex-wrap items-center gap-3 bg-soft p-4 text-sm">
      <p role="status" className="flex-1 basis-60">{checkingPlan ? 'Conferindo o plano…' : notice}</p>
      {!checkingPlan && <>
        {plan?.state === 'unlinked' ? <Link className="btn" href="/settings#plano">Vincular conta</Link>
          : plan?.url && <a className="btn" href={plan.url} target="_blank" rel="noreferrer">Ver planos</a>}
        <button type="button" className="btn secondary" onClick={refreshPlan}>Conferir novamente</button>
      </>}
    </div>
  );
  useEffect(() => {
    const url = new URL(window.location.href);
    if (canManage && ready && url.searchParams.get('connect') === '1') {
      const requested = url.searchParams.get('clientId');
      url.searchParams.delete('connect');
      url.searchParams.delete('clientId');
      window.history.replaceState(null, '', url);
      const clientId = requested ?? selectedClientId;
      if (clientId && !clients.some(c => c.id === clientId && c.status === 'active')) {
        setToast({ type: 'err', text: 'Cliente indisponível. Escolha um cliente ativo para conectar a caixa.' });
        return;
      }
      if (requested) setSelectedClientId(clientId);
      setForm(current => ({ ...current, clientId }));
      refreshPlan();
      setConnectOpen(true);
    }
  }, [canManage, ready, selectedClientId, clients, setSelectedClientId]);

  useEffect(() => {
    if (!canManage || !notice || checkingPlan) return;
    const check = () => { if (!document.hidden) refreshPlan(); };
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [canManage, notice, checkingPlan]);

  const [connectOpen, setConnectOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Connect form
  const [manualProvider, override] = useState(false);
  const [form, setForm] = useState({
    clientId: selectedClientId,
    email: '',
    displayName: '',
    provider: 'google',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
    username: '',
    dailyLimit: 25,
    warmupEnabled: true,
    warmupMode: 'native',
    skipWarmupLock: false,
  });

  function applyPreset(key: keyof typeof SMTP_PRESETS) {
    const p = SMTP_PRESETS[key];
    setForm((prev) => ({
      ...prev,
      provider: p.provider,
      smtpHost: p.smtpHost,
      smtpPort: p.smtpPort,
      smtpSecure: p.smtpSecure,
      imapHost: p.imapHost,
      imapPort: p.imapPort,
      imapSecure: p.imapSecure,
      dailyLimit: p.dailyLimit,
    }));
  }

  async function handleConnect(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || notice || !canManage) return;
    setToast(null);
    const field = e.currentTarget.elements.namedItem('password') as HTMLInputElement;
    const password = field.value;
    field.value = '';
    setSubmitting(true);
    try {
      const res = await fetch('/api/mailboxes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          password,
          clientId: form.clientId || null,
          username: form.username || form.email,
        }),
      });
      const data = (await res.json()) as {
        mailbox?: { id: string };
        connection?: { ok: boolean; smtp: boolean; imap: boolean | null };
        error?: string;
        dnsScore?: number;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Erro ao conectar caixa' });
        if (res.status === 402 || res.status === 503) refreshPlan();
        return;
      }
      if (!data.mailbox || !data.connection?.ok || !data.connection.smtp || !data.connection.imap) throw new Error();
      setConnectOpen(false);
      refreshPlan();
      setToast({
        type: 'ok',
        text: `Caixa conectada. Envio autenticado. Leitura das respostas confirmada. DNS ${data.dnsScore}/100.`,
      });
    } catch {
      setToast({
        type: 'err',
        text: 'Falha na conexão. Confira as caixas existentes antes de tentar novamente.',
      });
      return;
    } finally {
      setSubmitting(false);
    }
    await load();
  }

  async function handleCheckDns(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/mailboxes/${id}/check-dns`, { method: 'POST' });
      const data = (await res.json()) as { dnsReport?: { score: number }; error?: string };
      if (res.ok) {
        setToast({ type: 'ok', text: `Domínio conferido. Nota ${data.dnsReport?.score}/100.` });
        await load();
      } else {
        setToast({ type: 'err', text: data.error || 'Não foi possível conferir o domínio.' });
      }
    } catch {
      setToast({ type: 'err', text: 'Falha de conexão. Tente conferir o domínio novamente.' });
    } finally {
      setBusyId(null);
    }
  }

  async function handleTestAccess(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/mailboxes/${id}/test`, { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (data.ok) {
        setToast({ type: 'ok', text: 'Envio autenticado. Leitura das respostas confirmada.' });
      } else {
        setToast({ type: 'err', text: data.error || 'Não foi possível conferir o acesso.' });
      }
      await load();
    } catch {
      setToast({ type: 'err', text: 'Não conseguimos conferir o acesso. Confira a conexão e tente de novo.' });
    } finally {
      setBusyId(null);
    }
  }

  async function release(mb: MailboxRow) {
    try {
      await send(`/api/mailboxes/${mb.id}`, 'PATCH', { status: 'ready' });
      setToast({ type: 'ok', text: mb.email + ' liberada para campanhas.' });
    } catch (e) {
      setToast({ type: 'err', text: (e as Error).message });
    }
    await load();
  }

  async function handleDelete(mb: MailboxRow) {
    if (
      !confirm(
        mb.purchased
          ? `Cancelar ${mb.email}? Os envios param agora e a caixa não renova. A vaga volta para o seu plano no fim do mês já pago.`
          : `Remover ${mb.email}? Os envios param e a senha é apagada. As conversas e os resultados continuam disponíveis, e conectar a caixa de novo retoma o histórico.`,
      )
    )
      return;
    try {
      await send(`/api/mailboxes/${mb.id}`, 'DELETE');
      refreshPlan();
      setToast({
        type: 'ok',
        text: `${mb.email} ${mb.purchased ? 'cancelada' : 'removida'}. As conversas foram mantidas.`,
      });
    } catch (e) {
      setToast({ type: 'err', text: (e as Error).message });
    }
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="page-title">Caixas de e-mail</h1>
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => {
                setToast(null);
                setForm((current) => ({
                  ...current,
                  clientId: selectedClientId,
                  warmupMode: data?.managedWarmup ? 'external' : 'native',
                }));
                refreshPlan();
                setConnectOpen(true);
              }}
              disabled={!ready || submitting}
              className={data?.store ? 'btn secondary' : 'btn'}
            >
              Conectar a que já tenho
            </button>
            {data?.store && (
              <Link href="/mailboxes/buy" className="btn">
                <Plus className="h-4 w-4" />
                Contratar caixas
              </Link>
            )}
          </div>
        )}
      </div>
      <SendingNav />
      {canManage && !connectOpen && !checkingPlan && planWarning}
      {canManage && <Pending changed={load} />}
      <Unconfirmed canManage={canManage} changed={load} />
      {editing && (
        <EditMailbox
          mailbox={editing}
          close={() => edit(undefined)}
          managedWarmup={Boolean(data?.managedWarmup)}
          saved={(text, ok) => {
            edit(undefined);
            setToast({ type: ok ? 'ok' : 'err', text });
            void load();
          }}
        />
      )}

      {toast && !connectOpen && (
        <div
          role={toast.type === 'err' ? 'alert' : 'status'}
          className={`border px-4 py-3 text-sm font-medium ${
            toast.type === 'ok'
              ? 'border-line bg-positive text-accent'
              : 'border-line bg-negative text-danger'
          }`}
        >
          {toast.text}
        </div>
      )}

      <div className="data-table">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-canvas text-xs font-semibold uppercase text-muted">
              <tr>
                <th className="px-5 py-3.5">Caixa e cliente</th>
                <th className="px-4 py-3.5">Grupo MX</th>
                <th className="px-4 py-3.5">Status</th>
                <th className="px-4 py-3.5">Saúde DNS</th>
                <th className="px-4 py-3.5">Hoje</th>
                <th className="px-4 py-3.5">Warmup</th>
                <th className="px-5 py-3.5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {!data ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-muted">
                    {error ? (
                      <button className="text-danger" onClick={load}>
                        {error}
                      </button>
                    ) : (
                      'Carregando caixas…'
                    )}
                  </td>
                </tr>
              ) : mailboxes.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-muted">
                    {data.store
                      ? 'Nenhuma caixa ainda. Contrate caixas novas ou conecte as que você já tem.'
                      : 'Nenhuma caixa ainda. Conecte as que você já tem.'}
                  </td>
                </tr>
              ) : (
                mailboxes.map((mb) => {
                  const days = Math.max(
                    1,
                    Math.floor((Date.now() - new Date(mb.warmup_started_at).getTime()) / 86_400_000) + 1,
                  );
                  return (
                    <tr key={mb.id} className="hover:bg-canvas/70">
                      <td data-label="Caixa e cliente" className="px-5 py-4">
                        <p className="font-semibold text-ink">{mb.email}</p>
                        <p className="text-xs text-muted">
                          {mb.display_name} • {mb.client_name || 'Todos os clientes'}
                          {mb.managed && ' • Gerenciada pela OverRoi'}
                        </p>
                        {mb.last_error && <p className="mt-1 text-xs text-danger">{mb.last_error}</p>}
                      </td>
                      <td data-label="Grupo MX" className="px-4 py-4">
                        <MxBadge provider={mb.mx_group} />
                      </td>
                      <td data-label="Status" className="px-4 py-4">
                        <MailboxStatusBadge status={mb.status} />
                        {canManage && !mb.managed && ['warming', 'paused_bounce'].includes(mb.status) && (
                          <button
                            onClick={() => release(mb)}
                            className="mt-1 block text-left text-[11px] font-medium text-accent hover:underline"
                          >
                            {mb.status === 'warming' ? 'Liberar para campanhas' : 'Reativar envios'}
                          </button>
                        )}
                        {canManage && !mb.managed && mb.status === 'error' && (
                          <button
                            onClick={() => edit(mb)}
                            className="mt-1 block text-left text-[11px] font-medium text-accent hover:underline"
                          >
                            Atualizar senha
                          </button>
                        )}
                      </td>
                      <td data-label="Saúde DNS" className="px-4 py-4">
                        <div className="flex items-center gap-2">
                          {mb.dns_score >= 90 ? (
                            <ShieldCheck className="h-4 w-4 text-accent" />
                          ) : (
                            <ShieldAlert className="h-4 w-4 text-warning" />
                          )}
                          <span className="font-bold tabular-nums text-ink">{mb.dns_score}/100</span>
                        </div>
                        <div className="mt-1 flex gap-1 text-[11px]">
                          <span
                            className={`px-1.5 py-0.5 font-semibold ${
                              mb.dns_health?.spf?.ok
                                ? 'bg-positive text-accent'
                                : 'bg-negative text-danger'
                            }`}
                          >
                            SPF
                          </span>
                          <span
                            className={`px-1.5 py-0.5 font-semibold ${
                              mb.dns_health?.dkim?.ok
                                ? 'bg-positive text-accent'
                                : 'bg-negative text-danger'
                            }`}
                          >
                            DKIM
                          </span>
                          <span
                            className={`px-1.5 py-0.5 font-semibold ${
                              mb.dns_health?.dmarc?.ok
                                ? 'bg-positive text-accent'
                                : 'bg-negative text-danger'
                            }`}
                          >
                            DMARC
                          </span>
                        </div>
                        <DomainCheck box={mb} />
                      </td>
                      <td data-label="Hoje" className="px-4 py-4 tabular-nums">
                        <span className="font-semibold text-ink">{mb.sent_today}</span>
                        <span className="text-muted"> / {mb.daily_limit}</span>
                        <p className="text-[11px] text-muted">Total: {mb.sent_total}</p>
                      </td>
                      <td data-label="Warmup" className="px-4 py-4 text-xs">
                        <div className="flex items-center gap-1 font-medium text-warning">
                          <Flame className="h-3.5 w-3.5" />
                          Dia {days} • {mb.warmup_sent_today}/{mb.warmup_daily_target}
                        </div>
                        <p
                          className={`mt-1 tabular-nums ${
                            Number(mb.bounce_rate) >= 2 ? 'font-bold text-danger' : 'text-muted'
                          }`}
                        >
                          Bounce: {mb.bounce_rate}%
                        </p>
                      </td>
                      <td data-label="Ações" className="px-5 py-4 text-right">
                        {canManage && (
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              onClick={() => edit(mb)}
                              aria-label={'Editar ' + mb.email}
                              title="Editar"
                              className="border border-line px-2.5 py-1.5 text-xs font-medium text-copy hover:bg-soft"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              disabled={busyId === mb.id}
                              onClick={() => handleCheckDns(mb.id)}
                              aria-label={'Conferir agora o domínio de ' + mb.email}
                              title="Conferir domínio agora"
                              className="inline-flex items-center gap-1 border border-line px-2.5 py-1.5 text-xs font-medium text-copy hover:bg-soft disabled:opacity-60"
                            >
                              <RefreshCw
                                className={`h-3.5 w-3.5 ${busyId === mb.id ? 'animate-spin' : ''}`}
                              />
                              Conferir agora
                            </button>
                            <button
                              disabled={busyId === mb.id}
                              onClick={() => handleTestAccess(mb.id)}
                              title="Conferir envio e leitura das respostas"
                              className="border border-line px-2.5 py-1.5 text-xs font-medium text-copy hover:bg-soft disabled:opacity-60"
                            >
                              <Wifi className="h-3.5 w-3.5" />
                            </button>
                            {(!mb.managed || mb.purchased) && (
                              <button
                                onClick={() => handleDelete(mb)}
                                title={mb.purchased ? 'Cancelar caixa' : 'Remover'}
                                className="border border-line px-2.5 py-1.5 text-xs text-muted hover:border-line hover:bg-negative hover:text-danger"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Connect SMTP/IMAP Modal */}
      <Modal
        open={canManage && connectOpen}
        onClose={() => setConnectOpen(false)}
        title="Conectar caixa de e-mail"
        subtitle={notice ? undefined : "Só guardamos a senha criptografada após confirmar o envio e a leitura das respostas."}
        maxWidth="max-w-2xl"
      >
        {planWarning || <>
        <div className="mb-4 flex flex-wrap gap-2">
          <span className="text-xs font-semibold text-muted self-center">Preencher com</span>
          {(['google', 'microsoft', 'smtp'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                override(true);
                applyPreset(k);
              }}
              className="border border-line bg-canvas px-2.5 py-1 text-xs font-semibold text-copy hover:border-rule hover:bg-soft"
            >
              {k === 'google'
                ? 'Google Workspace'
                : k === 'microsoft'
                  ? 'Microsoft 365'
                  : 'Outro provedor'}
            </button>
          ))}
        </div>

        {form.provider === 'microsoft' && (
          <p className="mb-4 text-sm text-copy">
            O Microsoft 365 pode exigir uma forma de entrada que esta conexão por senha não aceita.
            Confira com quem administra o e-mail se o envio e a leitura por senha estão disponíveis.
          </p>
        )}
        <form onSubmit={handleConnect} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="cliente" className="mb-1 block text-xs font-semibold text-copy">
                Cliente
              </label>
              <select
                id="cliente"
                value={form.clientId}
                onChange={(e) => setForm({ ...form, clientId: e.target.value })}
                className="w-full border border-rule px-3 py-2 text-sm"
              >
                <option value="">Compartilhada entre clientes</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="nome-de-exibicao" className="mb-1 block text-xs font-semibold text-copy">
                Nome de exibição *
              </label>
              <input
                id="nome-de-exibicao"
                required
                value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                placeholder="Ana | Sua Empresa"
                className="w-full border border-rule px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="e-mail" className="mb-1 block text-xs font-semibold text-copy">
                E-mail *
              </label>
              <input
                id="e-mail"
                onBlur={(e) => {
                  if (manualProvider) return;
                  const host = e.target.value.toLowerCase().split('@')[1];
                  if (['gmail.com', 'googlemail.com'].includes(host)) applyPreset('google');
                  if (['outlook.com', 'hotmail.com', 'live.com', 'outlook.com.br'].includes(host))
                    applyPreset('microsoft');
                }}
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value, username: e.target.value })}
                placeholder="ana@suaempresa.com.br"
                className="w-full border border-rule px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="senha-ou-senha-de-app"
                className="mb-1 block text-xs font-semibold text-copy"
              >
                Senha ou senha de app *
              </label>
              <input
                id="senha-ou-senha-de-app"
                key={form.provider}
                type="password"
                name="password"
                autoComplete="new-password"
                maxLength={400}
                required
                disabled={submitting}
                placeholder="Senha SMTP/IMAP"
                className="w-full border border-rule px-3 py-2 text-sm"
              />
            </div>
          </div>

          <details key={form.provider} open={form.provider === 'smtp'}>
            <summary className="cursor-pointer text-sm">
              Servidores de envio e leitura{form.smtpHost && ' · ' + form.smtpHost}
            </summary>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="sm:col-span-3">
                <label htmlFor="host-smtp" className="mb-1 block text-xs font-semibold text-copy">
                  Host SMTP
                </label>
                <input
                  id="host-smtp"
                  required
                  value={form.smtpHost}
                  onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
                  className="w-full border border-rule px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="porta-smtp" className="mb-1 block text-xs font-semibold text-copy">
                  Porta SMTP
                </label>
                <input
                  id="porta-smtp"
                  type="number"
                  required
                  value={form.smtpPort}
                  onChange={(e) => setForm({ ...form, smtpPort: Number(e.target.value), smtpSecure: e.target.value === '465' })}
                  className="w-full border border-rule px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div className="sm:col-span-3">
                <label htmlFor="host-imap" className="mb-1 block text-xs font-semibold text-copy">
                  Host IMAP
                </label>
                <input
                  id="host-imap"
                  required
                  value={form.imapHost}
                  onChange={(e) => setForm({ ...form, imapHost: e.target.value })}
                  className="w-full border border-rule px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="porta-imap" className="mb-1 block text-xs font-semibold text-copy">
                  Porta IMAP
                </label>
                <input
                  id="porta-imap"
                  type="number"
                  required
                  value={form.imapPort}
                  onChange={(e) => setForm({ ...form, imapPort: Number(e.target.value), imapSecure: e.target.value !== '143' })}
                  className="w-full border border-rule px-3 py-2 text-sm"
                />
              </div>
            </div>
          </details>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="limite-diario-cold" className="mb-1 block text-xs font-semibold text-copy">
                Limite diário (cold)
              </label>
              <input
                id="limite-diario-cold"
                type="number"
                min={1}
                max={100}
                value={form.dailyLimit}
                onChange={(e) => setForm({ ...form, dailyLimit: Number(e.target.value) })}
                className="w-full border border-rule px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="modo-de-warmup" className="mb-1 block text-xs font-semibold text-copy">
                Aquecimento
              </label>
              <select
                id="modo-de-warmup"
                value={form.warmupMode}
                onChange={(e) => setForm({ ...form, warmupMode: e.target.value })}
                className="w-full border border-rule px-3 py-2 text-sm"
              >
                {data?.managedWarmup && <option value="external">Automático</option>}
                <option value="native">Só entre as suas caixas</option>
                <option value="off">Desativado</option>
              </select>
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-xs font-medium text-copy">
                <input
                  type="checkbox"
                  checked={form.skipWarmupLock}
                  onChange={(e) => setForm({ ...form, skipWarmupLock: e.target.checked })}
                />
                Caixa já aquecida (liberar já)
              </label>
            </div>
          </div>

          {toast?.type === 'err' && (
            <p role="alert" className="text-sm text-danger">
              {toast.text}
            </p>
          )}
          {submitting && <p role="status" className="text-sm">Conferindo envio e leitura das respostas…</p>}
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button type="button" onClick={() => setConnectOpen(false)} className="btn secondary">
              Cancelar
            </button>
            <button type="submit" disabled={submitting} className="btn">
              <CheckCircle2 className="h-4 w-4" />
              {submitting ? 'Conferindo…' : 'Verificar e conectar'}
            </button>
          </div>
        </form>
        </>}
      </Modal>
    </div>
  );
}
