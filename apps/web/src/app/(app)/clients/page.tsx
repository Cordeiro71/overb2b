'use client';

import React, { useEffect, useState } from 'react';
import { Building2, Flame, Globe, Mail, Plus, Send, Trash2, Users } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { Badge, Modal } from '@/components/ui';

interface ClientRecord {
  id: string;
  name: string;
  company_domain: string | null;
  industry: string | null;
  icp_profile: 'google' | 'microsoft' | 'brazil_smb' | 'mixed';
  alert_webhook_url: string | null;
  notes: string | null;
  status: string;
  mailbox_count: number;
  lead_count: number;
  active_campaigns: number;
  hot_leads: number;
}

const ICP_LABELS: Record<string, string> = {
  google: 'Startups / Google Workspace',
  microsoft: 'Corporativo / Microsoft 365',
  brazil_smb: 'PMEs Brasil / Misto',
  mixed: 'ICP Misto (Todos)',
};

export default function ClientsPage() {
  const { setSelectedClientId, refreshClients } = useClientScope();
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [name, setName] = useState('');
  const [companyDomain, setCompanyDomain] = useState('');
  const [industry, setIndustry] = useState('');
  const [icpProfile, setIcpProfile] = useState<'google' | 'microsoft' | 'brazil_smb' | 'mixed'>('mixed');
  const [alertWebhookUrl, setAlertWebhookUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await fetch('/api/clients');
      const data = (await res.json()) as { clients: ClientRecord[] };
      setClients(data.clients || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          companyDomain,
          industry,
          icpProfile,
          alertWebhookUrl,
          notes,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Erro ao criar cliente');
        return;
      }
      setModalOpen(false);
      setName('');
      setCompanyDomain('');
      setIndustry('');
      setAlertWebhookUrl('');
      setNotes('');
      await Promise.all([load(), refreshClients()]);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Remover este cliente e todas as suas campanhas/leads?')) return;
    await fetch(`/api/clients/${id}`, { method: 'DELETE' });
    await Promise.all([load(), refreshClients()]);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Clientes & Workspaces Isolados
          </h1>
          <p className="text-sm text-slate-500">
            Isole domínios, caixas, listas de opt-out e campanhas por cliente sem pagar taxa extra por subconta.
          </p>
        </div>
        <button
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          <Plus className="h-4 w-4" />
          Novo Cliente
        </button>
      </div>

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-48 animate-pulse rounded-xl bg-slate-200" />
          ))}
        </div>
      ) : clients.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <Building2 className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-medium text-slate-700">Nenhum cliente cadastrado ainda</p>
          <p className="mt-1 text-xs text-slate-500">
            Crie seu primeiro cliente ou workspace interno para conectar caixas e importar leads.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {clients.map((c) => (
            <div
              key={c.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-indigo-300"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">{c.name}</h3>
                    {c.company_domain && (
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
                        <Globe className="h-3 w-3" /> {c.company_domain}
                      </p>
                    )}
                  </div>
                  <Badge variant={c.status === 'active' ? 'success' : 'neutral'}>
                    {c.status === 'active' ? 'Ativo' : c.status}
                  </Badge>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <Badge variant="purple">{ICP_LABELS[c.icp_profile] || c.icp_profile}</Badge>
                  {c.industry && <Badge variant="neutral">{c.industry}</Badge>}
                </div>

                {c.notes && (
                  <p className="mt-3 line-clamp-2 text-xs text-slate-500">{c.notes}</p>
                )}

                <div className="mt-4 grid grid-cols-4 gap-2 rounded-lg bg-slate-50 p-3 text-center">
                  <div>
                    <Mail className="mx-auto h-3.5 w-3.5 text-slate-400" />
                    <p className="mt-1 text-sm font-bold text-slate-900 tabular-nums">{c.mailbox_count}</p>
                    <p className="text-[10px] text-slate-500">Caixas</p>
                  </div>
                  <div>
                    <Users className="mx-auto h-3.5 w-3.5 text-slate-400" />
                    <p className="mt-1 text-sm font-bold text-slate-900 tabular-nums">{c.lead_count}</p>
                    <p className="text-[10px] text-slate-500">Leads</p>
                  </div>
                  <div>
                    <Send className="mx-auto h-3.5 w-3.5 text-slate-400" />
                    <p className="mt-1 text-sm font-bold text-slate-900 tabular-nums">{c.active_campaigns}</p>
                    <p className="text-[10px] text-slate-500">Ativas</p>
                  </div>
                  <div>
                    <Flame className="mx-auto h-3.5 w-3.5 text-emerald-500" />
                    <p className="mt-1 text-sm font-bold text-emerald-700 tabular-nums">{c.hot_leads}</p>
                    <p className="text-[10px] text-slate-500">Quentes</p>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                <button
                  onClick={() => setSelectedClientId(c.id)}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                >
                  Filtrar no painel →
                </button>
                <button
                  onClick={() => handleDelete(c.id)}
                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  title="Excluir cliente"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Novo Cliente / Workspace"
        subtitle="Cada cliente tem isolamento total de caixas, leads, opt-out e alertas."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {error && (
            <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
          )}
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Nome do Cliente *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Acme Tecnologia"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Domínio Principal</label>
              <input
                value={companyDomain}
                onChange={(e) => setCompanyDomain(e.target.value)}
                placeholder="acme.com.br"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Segmento</label>
              <input
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="SaaS / Indústria / Logística"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Perfil predominante de ICP (MX)</label>
            <select
              value={icpProfile}
              onChange={(e) => setIcpProfile(e.target.value as typeof icpProfile)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              <option value="mixed">Misto (Google + Microsoft + PMEs BR)</option>
              <option value="google">Startups / SaaS / Agências (muito Google)</option>
              <option value="microsoft">Corporativo / Enterprise (muito Microsoft 365)</option>
              <option value="brazil_smb">PMEs tradicionais BR (Gmail / Locaweb / cPanel)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Webhook de Alerta de Leads Quentes (Slack / WhatsApp / n8n)
            </label>
            <input
              type="url"
              value={alertWebhookUrl}
              onChange={(e) => setAlertWebhookUrl(e.target.value)}
              placeholder="https://hooks.slack.com/services/..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Observações</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Detalhes da oferta, persona ou restrições do cliente..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {saving ? 'Salvando...' : 'Criar Cliente'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
