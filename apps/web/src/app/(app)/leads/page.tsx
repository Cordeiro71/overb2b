'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { Ban, CheckCircle2, Search, ShieldCheck, Upload } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { Badge, Modal, MxBadge } from '@/components/ui';

interface LeadRow {
  id: string;
  client_name: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  role_title: string | null;
  mx_host: string | null;
  mx_provider: string;
  validation_status: string;
  status: string;
}

interface LeadsSummary {
  total: number;
  google_count: number;
  microsoft_count: number;
  other_count: number;
  valid_count: number;
  pending_count: number;
  invalid_count: number;
}

const SAMPLE_CSV = `email,first_name,last_name,company,role
ana.silva@gmail.com,Ana,Silva,Studio Alfa,Diretora
carlos.souza@outlook.com,Carlos,Souza,Industria Beta,Gerente TI`;

export default function LeadsPage() {
  const { clients, selectedClientId } = useClientScope();
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [summary, setSummary] = useState<LeadsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [mxFilter, setMxFilter] = useState('');

  const [importOpen, setImportOpen] = useState(false);
  const [suppOpen, setSuppOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importClientId, setImportClientId] = useState('');
  const [importing, setImporting] = useState(false);
  const [validating, setValidating] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const [suppEmail, setSuppEmail] = useState('');
  const [suppItems, setSuppItems] = useState<Array<{ id: string; email: string; reason: string; created_at: string }>>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (selectedClientId) qs.set('clientId', selectedClientId);
      if (mxFilter) qs.set('mxProvider', mxFilter);
      if (search.trim()) qs.set('q', search.trim());

      const res = await fetch(`/api/leads?${qs.toString()}`);
      const data = (await res.json()) as { leads: LeadRow[]; summary: LeadsSummary };
      setLeads(data.leads || []);
      setSummary(data.summary || null);
    } finally {
      setLoading(false);
    }
  }, [selectedClientId, mxFilter, search]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    const targetClient = importClientId || selectedClientId || clients[0]?.id;
    if (!targetClient) {
      setBanner('Crie um cliente antes de importar leads.');
      return;
    }
    setImporting(true);
    setBanner(null);
    try {
      const res = await fetch('/api/leads/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: targetClient,
          csvText,
          runMxDetection: true,
        }),
      });
      const data = (await res.json()) as {
        imported?: number;
        skipped?: number;
        suppressed?: number;
        error?: string;
      };
      if (!res.ok) {
        setBanner(data.error || 'Erro ao importar CSV');
        return;
      }
      setImportOpen(false);
      setCsvText('');
      setBanner(
        `Importação concluída: ${data.imported} leads adicionados com MX detectado (${data.suppressed} bloqueados por opt-out, ${data.skipped} inválidos/duplicados ignorados).`,
      );
      await load();
    } finally {
      setImporting(false);
    }
  }

  async function handleValidatePending() {
    setValidating(true);
    setBanner(null);
    try {
      const res = await fetch('/api/leads/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: selectedClientId || undefined, limit: 50 }),
      });
      const data = (await res.json()) as {
        validated?: number;
        validCount?: number;
        invalidCount?: number;
        providerUsed?: string;
      };
      setBanner(
        `Validação (${data.providerUsed}): ${data.validated} checados → ${data.validCount} válidos, ${data.invalidCount} inválidos.`,
      );
      await load();
    } finally {
      setValidating(false);
    }
  }

  async function openSuppression() {
    setSuppOpen(true);
    const res = await fetch('/api/leads/suppression');
    const data = (await res.json()) as { items: typeof suppItems };
    setSuppItems(data.items || []);
  }

  async function addSuppression(e: React.FormEvent) {
    e.preventDefault();
    await fetch('/api/leads/suppression', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: suppEmail, reason: 'manual' }),
    });
    setSuppEmail('');
    await openSuppression();
    await load();
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setCsvText(String(reader.result || ''));
    reader.readAsText(file);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Base de Leads & Classificação MX
          </h1>
          <p className="text-sm text-slate-500">
            Armazenamento ilimitado no PostgreSQL com detecção gratuita de DNS MX para ESP Matching.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={openSuppression}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Ban className="h-4 w-4 text-rose-500" />
            Lista de Supressão
          </button>
          <button
            disabled={validating}
            onClick={handleValidatePending}
            className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
          >
            <ShieldCheck className="h-4 w-4" />
            {validating ? 'Validando...' : 'Validar Pendentes'}
          </button>
          <button
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Upload className="h-4 w-4" />
            Importar CSV
          </button>
        </div>
      </div>

      {banner && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm font-medium text-indigo-800">
          {banner}
        </div>
      )}

      {/* Summary Chips */}
      {summary && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Total de Leads</p>
            <p className="mt-1 text-xl font-bold text-slate-900 tabular-nums">{summary.total}</p>
          </div>
          <div className="rounded-xl border border-blue-100 bg-blue-50/40 p-4">
            <p className="text-xs text-blue-700">Google MX</p>
            <p className="mt-1 text-xl font-bold text-blue-900 tabular-nums">{summary.google_count}</p>
          </div>
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-4">
            <p className="text-xs text-indigo-700">Microsoft 365 MX</p>
            <p className="mt-1 text-xl font-bold text-indigo-900 tabular-nums">{summary.microsoft_count}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Outros / BR SMTP</p>
            <p className="mt-1 text-xl font-bold text-slate-800 tabular-nums">{summary.other_count}</p>
          </div>
          <div className="rounded-xl border border-emerald-100 bg-emerald-50/40 p-4">
            <p className="text-xs text-emerald-700">Válidos para Envio</p>
            <p className="mt-1 text-xl font-bold text-emerald-900 tabular-nums">{summary.valid_count}</p>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por e-mail, nome ou empresa..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <select
          value={mxFilter}
          onChange={(e) => setMxFilter(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
        >
          <option value="">Todos os MX</option>
          <option value="google">Apenas Google MX</option>
          <option value="microsoft">Apenas Microsoft 365</option>
          <option value="other">Outros / BR SMTP</option>
        </select>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">Lead</th>
                <th className="px-4 py-3">Empresa & Cargo</th>
                <th className="px-4 py-3">Cliente</th>
                <th className="px-4 py-3">MX Detectado</th>
                <th className="px-4 py-3">Validação</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-400">
                    Carregando leads...
                  </td>
                </tr>
              ) : leads.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-400">
                    Nenhum lead encontrado. Importe um CSV para começar.
                  </td>
                </tr>
              ) : (
                leads.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900">
                        {[l.first_name, l.last_name].filter(Boolean).join(' ') || l.email}
                      </p>
                      <p className="text-xs text-slate-500">{l.email}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-medium text-slate-800">{l.company || '—'}</p>
                      <p className="text-xs text-slate-500">{l.role_title || ''}</p>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-600">{l.client_name}</td>
                    <td className="px-4 py-3.5">
                      <MxBadge provider={l.mx_provider} />
                      {l.mx_host && (
                        <p className="mt-0.5 max-w-[180px] truncate text-[10px] text-slate-400">
                          {l.mx_host}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge
                        variant={
                          l.validation_status === 'valid'
                            ? 'success'
                            : l.validation_status === 'invalid'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {l.validation_status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge
                        variant={
                          l.status === 'replied'
                            ? 'success'
                            : l.status === 'bounced' || l.status === 'unsubscribed'
                              ? 'danger'
                              : 'neutral'
                        }
                      >
                        {l.status}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Import CSV Modal */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Importar Leads (CSV) + MX Routing Automático"
        subtitle="Aceita vírgula ou ponto-e-vírgula (Excel BR). Detectamos o provedor MX automaticamente."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleImport} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Cliente de Destino *</label>
            <select
              required
              value={importClientId || selectedClientId || clients[0]?.id || ''}
              onChange={(e) => setImportClientId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700">Arquivo .CSV ou Cole Abaixo</label>
            <button
              type="button"
              onClick={() => setCsvText(SAMPLE_CSV)}
              className="text-xs font-semibold text-indigo-600 hover:underline"
            >
              Preencher exemplo
            </button>
          </div>

          <input
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileUpload}
            className="block w-full text-xs text-slate-500 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
          />

          <textarea
            required
            rows={7}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="email,first_name,last_name,company,role"
            className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs focus:border-indigo-500 focus:outline-none"
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-600"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={importing}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              <CheckCircle2 className="h-4 w-4" />
              {importing ? 'Classificando MX e importando...' : 'Importar & Detectar MX'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Suppression List Modal */}
      <Modal
        open={suppOpen}
        onClose={() => setSuppOpen(false)}
        title="Lista Global de Supressão (Opt-Out & Hard Bounces)"
        subtitle="Nenhum e-mail listado aqui volta a receber disparos em nenhuma campanha."
      >
        <form onSubmit={addSuppression} className="mb-4 flex gap-2">
          <input
            type="email"
            required
            value={suppEmail}
            onChange={(e) => setSuppEmail(e.target.value)}
            placeholder="bloquear@empresa.com.br"
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700"
          >
            Bloquear
          </button>
        </form>
        <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
          {suppItems.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-400">Lista de supressão vazia.</p>
          ) : (
            suppItems.map((item) => (
              <div key={item.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                <span className="font-medium text-slate-800">{item.email}</span>
                <Badge variant="danger">{item.reason}</Badge>
              </div>
            ))
          )}
        </div>
      </Modal>
    </div>
  );
}
