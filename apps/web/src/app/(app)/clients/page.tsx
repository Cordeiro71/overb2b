'use client';
import { ClientNav } from '@/components/SectionNav';

import React, { useState } from 'react';
import { send, useData } from '@/lib/data';
import Link from 'next/link';
import { Archive, Building2, Globe, Plus } from 'lucide-react';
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
  const { setSelectedClientId, refreshClients, canManage } = useClientScope();
  const { data, error: failed, reload: load } = useData<{ clients: ClientRecord[] }>('/api/clients');
  const [archived, showArchived] = useState(false);
  const all = data?.clients || [];
  const clients = all.filter((c) => (c.status === 'archived') === archived);
  const hidden = all.filter((c) => c.status === 'archived').length;
  const [notice, say] = useState('');
  const [modalOpen, setModalOpen] = useState(false);

  const [name, setName] = useState('');
  const [companyDomain, setCompanyDomain] = useState('');
  const [industry, setIndustry] = useState('');
  const [icpProfile, setIcpProfile] = useState<'google' | 'microsoft' | 'brazil_smb' | 'mixed'>('mixed');
  const [alertWebhookUrl, setAlertWebhookUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [editing, edit] = useState('');
  function openClient(c?: ClientRecord) {
    edit(c?.id || '');
    setName(c?.name || '');
    setCompanyDomain(c?.company_domain || '');
    setIndustry(c?.industry || '');
    setIcpProfile(c?.icp_profile || 'mixed');
    setAlertWebhookUrl(c?.alert_webhook_url || '');
    setNotes(c?.notes || '');
    setError('');
    setModalOpen(true);
  }
  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = await fetch(editing ? '/api/clients/' + editing : '/api/clients', {
        method: editing ? 'PATCH' : 'POST',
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
    } catch {
      setError('Falha de conexão. Tente novamente.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(c: ClientRecord) {
    if (
      !confirm(
        'Arquivar ' +
          c.name +
          '? As campanhas e os fluxos são pausados. Contatos, conversas e resultados ficam guardados.',
      )
    )
      return;
    try {
      const r = await send<{ deleted?: boolean }>(`/api/clients/${c.id}`, 'DELETE');
      say(c.name + (r.deleted ? ' excluído.' : ' arquivado.'));
    } catch (e) {
      say((e as Error).message);
    }
    await Promise.all([load(), refreshClients()]);
  }
  async function restore(c: ClientRecord) {
    try {
      await send(`/api/clients/${c.id}`, 'PATCH', { status: 'active' });
      say(c.name + ' reativado. As campanhas continuam pausadas até você ativar.');
    } catch (e) {
      say((e as Error).message);
    }
    await Promise.all([load(), refreshClients()]);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="page-title">Clientes</h1>
        </div>
        {canManage && (
          <button onClick={() => openClient()} className="btn">
            <Plus className="h-4 w-4" />
            Novo cliente
          </button>
        )}
      </div>
      <ClientNav />
      {notice && (
        <p role="status" className="bg-soft px-4 py-3 text-sm">
          {notice}
        </p>
      )}
      {(hidden > 0 || archived) && (
        <button className="text-sm text-accent" onClick={() => showArchived(!archived)}>
          {archived ? 'Ver clientes ativos' : 'Ver arquivados (' + hidden + ')'}
        </button>
      )}
      {failed && (
        <button className="block text-sm text-danger" onClick={load}>
          {failed}
        </button>
      )}

      {!data ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-48 animate-pulse bg-line" />
          ))}
        </div>
      ) : clients.length === 0 ? (
        <div className="border border-dashed border-rule bg-white p-12 text-center">
          <Building2 className="mx-auto h-10 w-10 text-muted" />
          <p className="mt-3 text-sm font-medium text-copy">
            {archived ? 'Nenhum cliente arquivado' : 'Nenhum cliente cadastrado ainda'}
          </p>
          <p className="mt-1 text-xs text-muted">
            Crie seu primeiro cliente ou workspace interno para conectar caixas e importar leads.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
          {clients.map((c) => (
            <div key={c.id} className="flex flex-col justify-between border-t border-rule pt-5 pb-3">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-ink">{c.name}</h3>
                    {c.company_domain && (
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-muted">
                        <Globe className="h-3 w-3" /> {c.company_domain}
                      </p>
                    )}
                  </div>
                  <Badge variant={c.status === 'active' ? 'success' : 'neutral'}>
                    {c.status === 'active' ? 'Ativo' : c.status === 'archived' ? 'Arquivado' : 'Pausado'}
                  </Badge>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <Badge variant="primary">{ICP_LABELS[c.icp_profile] || c.icp_profile}</Badge>
                  {c.industry && <Badge variant="neutral">{c.industry}</Badge>}
                </div>

                {c.notes && <p className="mt-3 line-clamp-2 text-xs text-muted">{c.notes}</p>}

                <div className="mt-4 grid grid-cols-4 gap-2 bg-canvas p-3 text-center">
                  <div>
                    <p className="mt-1 text-lg font-medium text-ink tabular-nums">{c.mailbox_count}</p>
                    <p className="text-xs text-muted">Caixas</p>
                  </div>
                  <div>
                    <p className="mt-1 text-lg font-medium text-ink tabular-nums">{c.lead_count}</p>
                    <p className="text-xs text-muted">Leads</p>
                  </div>
                  <div>
                    <p className="mt-1 text-lg font-medium text-ink tabular-nums">{c.active_campaigns}</p>
                    <p className="text-xs text-muted">Campanhas</p>
                  </div>
                  <div>
                    <p className="mt-1 text-lg font-medium text-accent tabular-nums">{c.hot_leads}</p>
                    <p className="text-xs text-muted">Interesse</p>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
                <Link
                  href="/dashboard"
                  onClick={() => setSelectedClientId(c.id)}
                  className="text-xs font-semibold text-accent hover:text-accent"
                >
                  Hoje
                </Link>
                {canManage && (
                  <button className="text-xs font-semibold" onClick={() => openClient(c)}>
                    Editar
                  </button>
                )}
                <Link
                  className="text-xs font-semibold"
                  onClick={() => setSelectedClientId(c.id)}
                  href="/preferences"
                >
                  Preferências
                </Link>
                {canManage &&
                  (c.status === 'archived' ? (
                    <button className="text-xs font-semibold text-accent" onClick={() => restore(c)}>
                      Reativar
                    </button>
                  ) : (
                    <button
                      onClick={() => handleDelete(c)}
                      className="p-1 text-muted hover:bg-negative hover:text-danger"
                      title="Arquivar cliente"
                      aria-label={'Arquivar ' + c.name}
                    >
                      <Archive className="h-4 w-4" />
                    </button>
                  ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Editar cliente' : 'Novo cliente'}
        subtitle="Caixas, leads, descadastros e alertas ficam separados por cliente."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {error && <div className="bg-negative px-3 py-2 text-xs text-danger">{error}</div>}
          <div>
            <label htmlFor="nome-do-cliente" className="mb-1 block text-xs font-semibold text-copy">
              Nome do Cliente *
            </label>
            <input
              id="nome-do-cliente"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Acme Tecnologia"
              className="w-full border border-rule px-3 py-2 text-sm focus:border-accent"
            />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="dominio-principal" className="mb-1 block text-xs font-semibold text-copy">
                Domínio Principal
              </label>
              <input
                id="dominio-principal"
                value={companyDomain}
                onChange={(e) => setCompanyDomain(e.target.value)}
                placeholder="acme.com.br"
                className="w-full border border-rule px-3 py-2 text-sm focus:border-accent"
              />
            </div>
            <div>
              <label htmlFor="segmento" className="mb-1 block text-xs font-semibold text-copy">
                Segmento
              </label>
              <input
                id="segmento"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="SaaS / Indústria / Logística"
                className="w-full border border-rule px-3 py-2 text-sm focus:border-accent"
              />
            </div>
          </div>
          <div>
            <label
              htmlFor="perfil-predominante-de-icp-mx"
              className="mb-1 block text-xs font-semibold text-copy"
            >
              Perfil predominante de ICP (MX)
            </label>
            <select
              id="perfil-predominante-de-icp-mx"
              value={icpProfile}
              onChange={(e) => setIcpProfile(e.target.value as typeof icpProfile)}
              className="w-full border border-rule px-3 py-2 text-sm focus:border-accent"
            >
              <option value="mixed">Misto (Google + Microsoft + PMEs BR)</option>
              <option value="google">Startups / SaaS / Agências (muito Google)</option>
              <option value="microsoft">Corporativo / Enterprise (muito Microsoft 365)</option>
              <option value="brazil_smb">PMEs tradicionais BR (Gmail / Locaweb / cPanel)</option>
            </select>
          </div>
          <div>
            <label
              htmlFor="webhook-de-alerta-de-leads-quentes-slack-whatsapp-n8n"
              className="mb-1 block text-xs font-semibold text-copy"
            >
              Webhook de Alerta de Leads Quentes (Slack / WhatsApp / n8n)
            </label>
            <input
              id="webhook-de-alerta-de-leads-quentes-slack-whatsapp-n8n"
              type="url"
              value={alertWebhookUrl}
              onChange={(e) => setAlertWebhookUrl(e.target.value)}
              placeholder="https://hooks.slack.com/services/..."
              className="w-full border border-rule px-3 py-2 text-sm focus:border-accent"
            />
          </div>
          <div>
            <label htmlFor="observacoes" className="mb-1 block text-xs font-semibold text-copy">
              Observações
            </label>
            <textarea
              id="observacoes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Detalhes da oferta, persona ou restrições do cliente..."
              className="w-full border border-rule px-3 py-2 text-sm focus:border-accent"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="btn disabled:opacity-60">
              {saving ? 'Salvando...' : editing ? 'Salvar alterações' : 'Criar cliente'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
