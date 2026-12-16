'use client';
import { SendingNav } from '@/components/SectionNav';

import React, { useEffect, useState } from 'react';
import { send, sources, useData } from '@/lib/data';
import { EditMailbox, Unconfirmed } from './Edit';
import {
  CheckCircle2,
  CloudLightning,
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
  dns_health: {
    spf?: { ok: boolean; record?: string | null };
    dkim?: { ok: boolean; selectorFound?: string | null };
    dmarc?: { ok: boolean; policy?: string };
    mx?: { ok: boolean; primaryHost?: string | null };
    recommendations?: string[];
  };
  last_error: string | null;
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
  maildoso: {
    provider: 'maildoso',
    smtpHost: 'smtp.maildoso.com',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: 'imap.maildoso.com',
    imapPort: 993,
    imapSecure: true,
    dailyLimit: 15,
  },
  mailpit: {
    provider: 'smtp',
    smtpHost: 'mailpit',
    smtpPort: 1025,
    smtpSecure: false,
    imapHost: 'mailpit',
    imapPort: 1143,
    imapSecure: false,
    dailyLimit: 50,
  },
} as const;

export default function MailboxesPage() {
  const { clients, selectedClientId, canManage } = useClientScope();
  const {
    data,
    error,
    reload: load,
  } = useData<{ mailboxes: MailboxRow[] }>(sources.mailboxes(selectedClientId), { every: 60_000 });
  const mailboxes = data?.mailboxes || [];
  const [editing, edit] = useState<MailboxRow>();
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('connect') === '1') {
      setConnectOpen(true);
      url.searchParams.delete('connect');
      window.history.replaceState(null, '', url);
    }
  }, []);

  const [connectOpen, setConnectOpen] = useState(false);
  const [provisionOpen, setProvisionOpen] = useState(false);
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
    password: '',
    dailyLimit: 25,
    warmupEnabled: true,
    warmupMode: 'native',
    skipWarmupLock: false,
  });

  // Provision 1-click form
  const [provForm, setProvForm] = useState({
    clientId: '',
    vendor: 'zapmail',
    domain: '',
    count: 3,
    firstNamePrefix: 'Lucas',
    lastNamePrefix: 'Comercial',
    providerType: 'google',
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

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    setToast(null);
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/mailboxes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          clientId: form.clientId || null,
          username: form.username || form.email,
        }),
      });
      const data = (await res.json()) as {
        externalWarmupNote?: string;
        externalWarmupFailed?: boolean;
        mailbox?: { id: string };
        error?: string;
        dnsReport?: { score: number };
      };
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Erro ao conectar caixa' });
        return;
      }
      setConnectOpen(false);
      setForm((f) => ({ ...f, password: '' }));
      const connection = data.mailbox
        ? await fetch('/api/mailboxes/' + data.mailbox.id + '/test', { method: 'POST' })
            .then(async (r) => r.ok && (await r.json()).ok)
            .catch(() => false)
        : false;
      setToast({
        type: data.externalWarmupFailed || !connection ? 'err' : 'ok',
        text: `Caixa cadastrada · DNS ${data.dnsReport?.score ?? 0}/100. ${connection ? 'Envio autenticado.' : 'Não foi possível autenticar o envio. Confira as credenciais.'} ${data.externalWarmupNote || ''}`,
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

  async function handleProvision(e: React.FormEvent) {
    e.preventDefault();
    setToast(null);
    if (submitting) return;
    setSubmitting(true);
    try {
      if (
        !confirm(
          'Provisionar ' +
            provForm.count +
            ' caixas em ' +
            provForm.domain +
            ' para ' +
            (clients.find((c) => c.id === selectedClientId)?.name || 'uso compartilhado na organização') +
            '? O fornecedor poderá cobrar pela criação.',
        )
      )
        return;
      const res = await fetch('/api/mailboxes/provision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...provForm,
          clientId: provForm.clientId || selectedClientId || null,
        }),
      });
      const data = (await res.json()) as { error?: string; count?: number };
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Erro no provisionamento' });
        return;
      }
      setProvisionOpen(false);
      setToast({
        type: 'ok',
        text: `${data.count || 0} caixa(s) provisionada(s) e colocadas em aquecimento automático!`,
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
        setToast({ type: 'ok', text: `Auditoria DNS concluída: ${data.dnsReport?.score}/100.` });
        await load();
      } else {
        setToast({ type: 'err', text: data.error || 'Falha na checagem DNS' });
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleTestSmtp(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/mailboxes/${id}/test`, { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (data.ok) {
        setToast({ type: 'ok', text: 'Conexão SMTP autenticada com sucesso!' });
      } else {
        setToast({ type: 'err', text: `Falha SMTP: ${data.error}` });
      }
      await load();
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
        'Remover ' +
          mb.email +
          '? Os envios param e a senha é apagada. As conversas e os resultados continuam disponíveis, e conectar a caixa de novo retoma o histórico.',
      )
    )
      return;
    try {
      await send(`/api/mailboxes/${mb.id}`, 'DELETE');
      setToast({ type: 'ok', text: mb.email + ' removida. As conversas foram mantidas.' });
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
                setProvisionOpen(true);
              }}
              className="btn secondary"
            >
              <CloudLightning className="h-4 w-4" />
              Provisionar caixas
            </button>
            <button
              onClick={() => {
                setToast(null);
                setForm((current) => ({ ...current, clientId: selectedClientId }));
                setConnectOpen(true);
              }}
              className="btn"
            >
              <Plus className="h-4 w-4" />
              Conectar caixa
            </button>
          </div>
        )}
      </div>
      <SendingNav />
      <Unconfirmed canManage={canManage} changed={load} />
      {editing && (
        <EditMailbox
          mailbox={editing}
          close={() => edit(undefined)}
          saved={(text, ok) => {
            edit(undefined);
            setToast({ type: ok ? 'ok' : 'err', text });
            void load();
          }}
        />
      )}

      {toast && (
        <div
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
                    Nenhuma caixa conectada. Clique em <strong>Conectar caixa</strong> ou{' '}
                    <strong>Provisionar caixas</strong>.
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
                          {mb.display_name} • {mb.client_name || 'Pool Compartilhado'}
                        </p>
                        {mb.last_error && <p className="mt-1 text-xs text-danger">{mb.last_error}</p>}
                      </td>
                      <td data-label="Grupo MX" className="px-4 py-4">
                        <MxBadge provider={mb.mx_group} />
                      </td>
                      <td data-label="Status" className="px-4 py-4">
                        <MailboxStatusBadge status={mb.status} />
                        {canManage && ['warming', 'paused_bounce'].includes(mb.status) && (
                          <button
                            onClick={() => release(mb)}
                            className="mt-1 block text-left text-[11px] font-medium text-accent hover:underline"
                          >
                            {mb.status === 'warming' ? 'Liberar para campanhas' : 'Reativar envios'}
                          </button>
                        )}
                        {canManage && mb.status === 'error' && (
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
                              title="Reauditar DNS (SPF/DKIM/DMARC/MX)"
                              className="border border-line px-2.5 py-1.5 text-xs font-medium text-copy hover:bg-soft disabled:opacity-60"
                            >
                              <RefreshCw
                                className={`h-3.5 w-3.5 ${busyId === mb.id ? 'animate-spin' : ''}`}
                              />
                            </button>
                            <button
                              disabled={busyId === mb.id}
                              onClick={() => handleTestSmtp(mb.id)}
                              title="Testar conexão SMTP"
                              className="border border-line px-2.5 py-1.5 text-xs font-medium text-copy hover:bg-soft disabled:opacity-60"
                            >
                              <Wifi className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => handleDelete(mb)}
                              title="Remover"
                              className="border border-line px-2.5 py-1.5 text-xs text-muted hover:border-line hover:bg-negative hover:text-danger"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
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
        open={connectOpen}
        onClose={() => {
          setConnectOpen(false);
          setForm((f) => ({ ...f, password: '' }));
        }}
        title="Conectar caixa de e-mail"
        subtitle="Credenciais criptografadas em AES-256-GCM. DNS auditado automaticamente ao salvar."
        maxWidth="max-w-2xl"
      >
        <div className="mb-4 flex flex-wrap gap-2">
          <span className="text-xs font-semibold text-muted self-center">Preencher com</span>
          {(['google', 'microsoft', 'maildoso', 'mailpit'] as const).map((k) => (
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
                  : k === 'maildoso'
                    ? 'Maildoso SMTP'
                    : 'Mailpit (Dev Local)'}
            </button>
          ))}
        </div>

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
                <option value="">Pool Compartilhado / Semente</option>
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
                placeholder="Lucas | Sua Empresa"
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
                placeholder="lucas@tryempresa.com"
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
                type="password"
                required
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder="Senha SMTP/IMAP"
                className="w-full border border-rule px-3 py-2 text-sm"
              />
            </div>
          </div>

          <details>
            <summary className="cursor-pointer text-sm">
              Servidores de envio e leitura · {form.smtpHost}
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
                  onChange={(e) => setForm({ ...form, smtpPort: Number(e.target.value) })}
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
                  onChange={(e) => setForm({ ...form, imapPort: Number(e.target.value) })}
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
                <option value="native">Pool Nativo OverB2B</option>
                <option value="external">Externo · Instantly</option>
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
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setConnectOpen(false)} className="btn secondary">
              Cancelar
            </button>
            <button type="submit" disabled={submitting} className="btn">
              <CheckCircle2 className="h-4 w-4" />
              {submitting ? 'Conectando…' : 'Salvar e auditar DNS'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Provision 1-Click Modal */}
      <Modal
        open={provisionOpen}
        onClose={() => setProvisionOpen(false)}
        title="Provisionar caixas de e-mail"
        subtitle="Crie caixas Google Workspace, Microsoft 365 ou SMTP com DNS automático via Zapmail ou Maildoso."
      >
        <form onSubmit={handleProvision} className="space-y-4">
          <div className="bg-soft p-3 text-xs text-ink">
            Configure sua chave <strong>Zapmail</strong> ou <strong>Maildoso</strong> em{' '}
            <em>Configurações → Integrações</em> para disparar a criação real. No modo SaaS, você revende
            cada caixa com margem recorrente.
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="fornecedor" className="mb-1 block text-xs font-semibold text-copy">
                Fornecedor
              </label>
              <select
                id="fornecedor"
                value={provForm.vendor}
                onChange={(e) => setProvForm({ ...provForm, vendor: e.target.value })}
                className="w-full border border-rule px-3 py-2 text-sm"
              >
                <option value="zapmail">Zapmail (Google / Microsoft 365)</option>
                <option value="maildoso">Maildoso (SMTP Dedicado / Google)</option>
              </select>
            </div>
            <div>
              <label htmlFor="tipo-de-caixa" className="mb-1 block text-xs font-semibold text-copy">
                Tipo de caixa
              </label>
              <select
                id="tipo-de-caixa"
                value={provForm.providerType}
                onChange={(e) => setProvForm({ ...provForm, providerType: e.target.value })}
                className="w-full border border-rule px-3 py-2 text-sm"
              >
                <option value="google">Google Workspace</option>
                <option value="microsoft">Microsoft 365 (Outlook)</option>
                <option value="smtp">SMTP Privado</option>
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div className="col-span-2">
              <label htmlFor="dominio-secundario" className="mb-1 block text-xs font-semibold text-copy">
                Domínio secundário *
              </label>
              <input
                id="dominio-secundario"
                required
                value={provForm.domain}
                onChange={(e) => setProvForm({ ...provForm, domain: e.target.value })}
                placeholder="tryminhaempresa.com"
                className="w-full border border-rule px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="qtd-caixas" className="mb-1 block text-xs font-semibold text-copy">
                Qtd. Caixas
              </label>
              <input
                id="qtd-caixas"
                type="number"
                min={1}
                max={10}
                value={provForm.count}
                onChange={(e) => setProvForm({ ...provForm, count: Number(e.target.value) })}
                className="w-full border border-rule px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="primeiro-nome" className="mb-1 block text-xs font-semibold text-copy">
                Primeiro nome
              </label>
              <input
                id="primeiro-nome"
                required
                value={provForm.firstNamePrefix}
                onChange={(e) => setProvForm({ ...provForm, firstNamePrefix: e.target.value })}
                className="w-full border border-rule px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="sobrenome" className="mb-1 block text-xs font-semibold text-copy">
                Sobrenome
              </label>
              <input
                id="sobrenome"
                value={provForm.lastNamePrefix}
                onChange={(e) => setProvForm({ ...provForm, lastNamePrefix: e.target.value })}
                className="w-full border border-rule px-3 py-2 text-sm"
              />
            </div>
          </div>

          {toast?.type === 'err' && (
            <p role="alert" className="text-sm text-danger">
              {toast.text}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setProvisionOpen(false)} className="btn secondary">
              Cancelar
            </button>
            <button type="submit" disabled={submitting} className="btn">
              {submitting ? 'Provisionando…' : 'Provisionar caixas'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
