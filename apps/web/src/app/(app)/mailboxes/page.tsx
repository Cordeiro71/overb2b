'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  CheckCircle2,
  CloudLightning,
  Flame,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wifi,
} from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { Badge, MailboxStatusBadge, Modal, MxBadge } from '@/components/ui';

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
  const { clients, selectedClientId } = useClientScope();
  const [mailboxes, setMailboxes] = useState<MailboxRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [connectOpen, setConnectOpen] = useState(false);
  const [provisionOpen, setProvisionOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Connect form
  const [form, setForm] = useState({
    clientId: '',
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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = selectedClientId ? `?clientId=${selectedClientId}` : '';
      const res = await fetch(`/api/mailboxes${qs}`);
      const data = (await res.json()) as { mailboxes: MailboxRow[] };
      setMailboxes(data.mailboxes || []);
    } finally {
      setLoading(false);
    }
  }, [selectedClientId]);

  useEffect(() => {
    load();
  }, [load]);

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
    const res = await fetch('/api/mailboxes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...form,
        clientId: form.clientId || selectedClientId || null,
        username: form.username || form.email,
      }),
    });
    const data = (await res.json()) as { error?: string; dnsReport?: { score: number } };
    if (!res.ok) {
      setToast({ type: 'err', text: data.error || 'Erro ao conectar caixa' });
      return;
    }
    setConnectOpen(false);
    setToast({
      type: 'ok',
      text: `Caixa conectada e auditada! Score DNS inicial: ${data.dnsReport?.score ?? 0}/100.`,
    });
    await load();
  }

  async function handleProvision(e: React.FormEvent) {
    e.preventDefault();
    setToast(null);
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

  async function handlePromoteReady(id: string) {
    await fetch(`/api/mailboxes/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'ready' }),
    });
    await load();
  }

  async function handleDelete(id: string) {
    if (!confirm('Remover esta caixa postal?')) return;
    await fetch(`/api/mailboxes/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Caixas Postais & Saúde DNS
          </h1>
          <p className="text-sm text-slate-500">
            Auditoria automática de SPF, DKIM, DMARC e MX, trava de bounce (2%) e provisionamento via Zapmail/Maildoso.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setProvisionOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            <CloudLightning className="h-4 w-4" />
            Provisionar 1-Clique (API)
          </button>
          <button
            onClick={() => setConnectOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            Conectar SMTP / IMAP
          </button>
        </div>
      </div>

      {toast && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {toast.text}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3.5">Caixa & Cliente</th>
                <th className="px-4 py-3.5">Grupo MX</th>
                <th className="px-4 py-3.5">Status</th>
                <th className="px-4 py-3.5">DNS (SPF/DKIM/DMARC)</th>
                <th className="px-4 py-3.5">Envios Hoje</th>
                <th className="px-4 py-3.5">Warmup & Bounce</th>
                <th className="px-5 py-3.5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-slate-400">
                    Carregando caixas...
                  </td>
                </tr>
              ) : mailboxes.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-slate-400">
                    Nenhuma caixa conectada. Clique em <strong>Conectar SMTP / IMAP</strong> ou{' '}
                    <strong>Provisionar 1-Clique</strong>.
                  </td>
                </tr>
              ) : (
                mailboxes.map((mb) => {
                  const days = Math.max(
                    1,
                    Math.floor(
                      (Date.now() - new Date(mb.warmup_started_at).getTime()) / 86_400_000,
                    ) + 1,
                  );
                  return (
                    <tr key={mb.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-4">
                        <p className="font-semibold text-slate-900">{mb.email}</p>
                        <p className="text-xs text-slate-500">
                          {mb.display_name} • {mb.client_name || 'Pool Compartilhado'}
                        </p>
                        {mb.last_error && (
                          <p className="mt-1 text-xs text-rose-600">{mb.last_error}</p>
                        )}
                      </td>
                      <td className="px-4 py-4">
                        <MxBadge provider={mb.mx_group} />
                      </td>
                      <td className="px-4 py-4">
                        <MailboxStatusBadge status={mb.status} />
                        {mb.status === 'warming' && (
                          <button
                            onClick={() => handlePromoteReady(mb.id)}
                            className="mt-1 block text-[11px] font-medium text-indigo-600 hover:underline"
                          >
                            Liberar para campanhas
                          </button>
                        )}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex items-center gap-2">
                          {mb.dns_score >= 90 ? (
                            <ShieldCheck className="h-4 w-4 text-emerald-600" />
                          ) : (
                            <ShieldAlert className="h-4 w-4 text-amber-500" />
                          )}
                          <span className="font-bold tabular-nums text-slate-800">
                            {mb.dns_score}/100
                          </span>
                        </div>
                        <div className="mt-1 flex gap-1 text-[10px]">
                          <span
                            className={`rounded px-1.5 py-0.5 font-semibold ${
                              mb.dns_health?.spf?.ok
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            SPF
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-semibold ${
                              mb.dns_health?.dkim?.ok
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            DKIM
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-semibold ${
                              mb.dns_health?.dmarc?.ok
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            DMARC
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-4 tabular-nums">
                        <span className="font-semibold text-slate-900">{mb.sent_today}</span>
                        <span className="text-slate-400"> / {mb.daily_limit}</span>
                        <p className="text-[11px] text-slate-400">Total: {mb.sent_total}</p>
                      </td>
                      <td className="px-4 py-4 text-xs">
                        <div className="flex items-center gap-1 font-medium text-amber-700">
                          <Flame className="h-3.5 w-3.5" />
                          Dia {days} • {mb.warmup_sent_today}/{mb.warmup_daily_target}
                        </div>
                        <p
                          className={`mt-1 tabular-nums ${
                            Number(mb.bounce_rate) >= 2 ? 'font-bold text-rose-600' : 'text-slate-500'
                          }`}
                        >
                          Bounce: {mb.bounce_rate}%
                        </p>
                      </td>
                      <td className="px-5 py-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            disabled={busyId === mb.id}
                            onClick={() => handleCheckDns(mb.id)}
                            title="Reauditar DNS (SPF/DKIM/DMARC/MX)"
                            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${busyId === mb.id ? 'animate-spin' : ''}`} />
                          </button>
                          <button
                            disabled={busyId === mb.id}
                            onClick={() => handleTestSmtp(mb.id)}
                            title="Testar conexão SMTP"
                            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                          >
                            <Wifi className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => handleDelete(mb.id)}
                            title="Excluir"
                            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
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
        onClose={() => setConnectOpen(false)}
        title="Conectar Caixa Postal (SMTP / IMAP)"
        subtitle="Credenciais criptografadas em AES-256-GCM. DNS auditado automaticamente ao salvar."
        maxWidth="max-w-2xl"
      >
        <div className="mb-4 flex flex-wrap gap-2">
          <span className="text-xs font-semibold text-slate-500 self-center">Presets rápidos:</span>
          {(['google', 'microsoft', 'maildoso', 'mailpit'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => applyPreset(k)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-indigo-300 hover:bg-indigo-50"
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
              <label className="mb-1 block text-xs font-semibold text-slate-700">Cliente</label>
              <select
                value={form.clientId}
                onChange={(e) => setForm({ ...form, clientId: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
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
              <label className="mb-1 block text-xs font-semibold text-slate-700">Nome de Exibição *</label>
              <input
                required
                value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                placeholder="Lucas | Sua Empresa"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">E-mail *</label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value, username: e.target.value })}
                placeholder="lucas@tryempresa.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Senha / App Password *</label>
              <input
                type="password"
                required
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder="Senha SMTP/IMAP"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <div className="sm:col-span-3">
              <label className="mb-1 block text-xs font-semibold text-slate-700">Host SMTP</label>
              <input
                required
                value={form.smtpHost}
                onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Porta SMTP</label>
              <input
                type="number"
                required
                value={form.smtpPort}
                onChange={(e) => setForm({ ...form, smtpPort: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <div className="sm:col-span-3">
              <label className="mb-1 block text-xs font-semibold text-slate-700">Host IMAP</label>
              <input
                required
                value={form.imapHost}
                onChange={(e) => setForm({ ...form, imapHost: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Porta IMAP</label>
              <input
                type="number"
                required
                value={form.imapPort}
                onChange={(e) => setForm({ ...form, imapPort: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Limite diário (cold)</label>
              <input
                type="number"
                min={1}
                max={100}
                value={form.dailyLimit}
                onChange={(e) => setForm({ ...form, dailyLimit: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Modo Warmup</label>
              <select
                value={form.warmupMode}
                onChange={(e) => setForm({ ...form, warmupMode: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="native">Pool Nativo OverB2B</option>
                <option value="external">Ponte Externa (Instantly API)</option>
                <option value="off">Desativado</option>
              </select>
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={form.skipWarmupLock}
                  onChange={(e) => setForm({ ...form, skipWarmupLock: e.target.checked })}
                />
                Caixa já aquecida (liberar já)
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setConnectOpen(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-600"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              <CheckCircle2 className="h-4 w-4" />
              Salvar & Auditar DNS
            </button>
          </div>
        </form>
      </Modal>

      {/* Provision 1-Click Modal */}
      <Modal
        open={provisionOpen}
        onClose={() => setProvisionOpen(false)}
        title="Provisionar Caixas 1-Clique (White-Label API)"
        subtitle="Crie caixas Google Workspace, Microsoft 365 ou SMTP com DNS automático via Zapmail ou Maildoso."
      >
        <form onSubmit={handleProvision} className="space-y-4">
          <div className="rounded-lg bg-indigo-50 p-3 text-xs text-indigo-800">
            Configure sua chave <strong>Zapmail</strong> ou <strong>Maildoso</strong> em{' '}
            <em>Configurações → Integrações</em> para disparar a criação real. No modo SaaS, você
            revende cada caixa com margem recorrente.
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Fornecedor API</label>
              <select
                value={provForm.vendor}
                onChange={(e) => setProvForm({ ...provForm, vendor: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="zapmail">Zapmail (Google / Microsoft 365)</option>
                <option value="maildoso">Maildoso (SMTP Dedicado / Google)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Tipo de Caixa</label>
              <select
                value={provForm.providerType}
                onChange={(e) => setProvForm({ ...provForm, providerType: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="google">Google Workspace</option>
                <option value="microsoft">Microsoft 365 (Outlook)</option>
                <option value="smtp">SMTP Privado</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700">Domínio Secundário *</label>
              <input
                required
                value={provForm.domain}
                onChange={(e) => setProvForm({ ...provForm, domain: e.target.value })}
                placeholder="tryminhaempresa.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Qtd. Caixas</label>
              <input
                type="number"
                min={1}
                max={10}
                value={provForm.count}
                onChange={(e) => setProvForm({ ...provForm, count: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Primeiro Nome</label>
              <input
                required
                value={provForm.firstNamePrefix}
                onChange={(e) => setProvForm({ ...provForm, firstNamePrefix: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Sobrenome</label>
              <input
                value={provForm.lastNamePrefix}
                onChange={(e) => setProvForm({ ...provForm, lastNamePrefix: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setProvisionOpen(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-600"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              Provisionar Agora
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
