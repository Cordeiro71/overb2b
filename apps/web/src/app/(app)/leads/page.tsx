'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { Ban, CheckCircle2, Search, ShieldCheck, Upload } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { Badge, Metric, Modal, MxBadge } from '@/components/ui';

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
  cnpj_root: string | null;
  outreach_paused_at: string | null;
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

const leadLabels: Record<string, string> = {
  active: 'Ativo',
  replied: 'Respondeu',
  bounced: 'Devolvido',
  unsubscribed: 'Descadastrado',
  valid: 'Válido',
  pending: 'Pendente',
  invalid: 'Inválido',
  risky: 'Com risco',
  catch_all: 'Catch-all',
};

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

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('import') === '1') {
      setImportOpen(true);
      url.searchParams.delete('import');
      window.history.replaceState(null, '', url);
    }
  }, []);

  const [importOpen, setImportOpen] = useState(false);
  const [suppOpen, setSuppOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importClientId, setImportClientId] = useState('');
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const [validating, setValidating] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const [suppEmail, setSuppEmail] = useState('');
  const [suppItems, setSuppItems] = useState<
    Array<{ id: string; email: string; client_name: string | null; reason: string; created_at: string }>
  >([]);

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
    setImportError('');
    const targetClient = importClientId || selectedClientId || clients[0]?.id;
    if (!targetClient) {
      setImportError('Crie um cliente antes de importar leads.');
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
        setImportError(data.error || 'Erro ao importar CSV');
        return;
      }
      setImportOpen(false);
      setCsvText('');
      setBanner(
        `Importação concluída: ${data.imported} leads adicionados (${data.suppressed} bloqueados por opt-out, ${data.skipped} inválidos/duplicados ignorados).`,
      );
      await load();
    } catch {
      setImportError('Falha na importação. Verifique a conexão e tente novamente.');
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
      if (!res.ok) throw new Error();
      setBanner(!data.validated ? 'Nenhum endereço pendente.' : data.providerUsed === 'native_dns' ?
        'O DNS só confirma o domínio. Configure MillionVerifier ou Reoon para validar os endereços antes do envio.' :
        `Validação (${data.providerUsed}): ${data.validated} checados → ${data.validCount} válidos, ${data.invalidCount} inválidos.`,
      );
      await load();
    } catch {
      setBanner('Não foi possível validar os contatos. Tente novamente.');
    } finally {
      setValidating(false);
    }
  }

  async function openSuppression() {
    setSuppOpen(true);
    const res = await fetch('/api/leads/suppression' + (selectedClientId ? '?clientId=' + selectedClientId : ''));
    const data = (await res.json()) as { items: typeof suppItems };
    setSuppItems(data.items || []);
  }

  async function addSuppression(e: React.FormEvent) {
    e.preventDefault();
    await fetch('/api/leads/suppression', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: suppEmail, clientId: selectedClientId || null, reason: 'manual' }),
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
          <h1 className="page-title">Empresas</h1>
          <p className="text-sm text-muted">
            Consulte os contatos e valide os endereços antes de enviar.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button onClick={openSuppression} className="btn secondary">
            <Ban className="h-4 w-4 text-danger" />
            Lista de supressão
          </button>
          <button disabled={validating} onClick={handleValidatePending} className="btn secondary">
            <ShieldCheck className="h-4 w-4" />
            {validating ? 'Validando...' : 'Validar pendentes'}
          </button>
          <button
            onClick={() => {
              setImportError('');
              setImportClientId(selectedClientId);
              setImportOpen(true);
            }}
            className="btn"
          >
            <Upload className="h-4 w-4" />
            Importar CSV
          </button>
        </div>
      </div>

      {banner && (
        <div className="border border-rule bg-soft px-4 py-3 text-sm font-medium text-ink">{banner}</div>
      )}

      {/* Summary Chips */}
      {summary && (
        <div className="metrics compact">
          <Metric label="Total de leads" value={summary.total} />
          <Metric label="Google MX" value={summary.google_count} />
          <Metric label="Microsoft 365" value={summary.microsoft_count} />
          <Metric label="Outros MX" value={summary.other_count} />
          <Metric label="Válidos" value={summary.valid_count} tone="success" />
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <input
            aria-label="Buscar leads"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por e-mail, nome ou empresa..."
            className="w-full border border-line bg-white py-2 pl-9 pr-3 text-sm focus:border-accent"
          />
        </div>
        <select
          aria-label="Filtrar por provedor MX"
          value={mxFilter}
          onChange={(e) => setMxFilter(e.target.value)}
          className="border border-line bg-white px-3 py-2 text-sm text-copy"
        >
          <option value="">Todos os MX</option>
          <option value="google">Apenas Google MX</option>
          <option value="microsoft">Apenas Microsoft 365</option>
          <option value="other">Outros / BR SMTP</option>
        </select>
      </div>

      {/* Table */}
      <div className="data-table">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-canvas text-xs font-semibold uppercase text-muted">
              <tr>
                <th className="px-5 py-3">Lead</th>
                <th className="px-4 py-3">Empresa e cargo</th>
                <th className="px-4 py-3">Cliente</th>
                <th className="px-4 py-3">Provedor MX</th>
                <th className="px-4 py-3">Validação</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-muted">
                    Carregando leads...
                  </td>
                </tr>
              ) : leads.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-muted">
                    Nenhum lead encontrado. Importe um CSV para começar.
                  </td>
                </tr>
              ) : (
                leads.map((l) => (
                  <tr key={l.id} className="hover:bg-canvas/70">
                    <td data-label="Lead" className="px-5 py-3.5">
                      <p className="font-semibold text-ink">
                        {[l.first_name, l.last_name].filter(Boolean).join(' ') || l.email}
                      </p>
                      <p className="text-xs text-muted">{l.email}</p>
                    </td>
                    <td data-label="Empresa e cargo" className="px-4 py-3.5">
                      <p className="font-medium text-ink">{l.company || '—'}</p>
                      {l.cnpj_root && <p className="text-xs text-muted">Raiz CNPJ {l.cnpj_root}</p>}
                      {l.outreach_paused_at && <p className="text-xs text-warning">Prospecção pausada</p>}
                      <p className="text-xs text-muted">{l.role_title || ''}</p>
                    </td>
                    <td data-label="Cliente" className="px-4 py-3.5 text-xs text-copy">
                      {l.client_name}
                    </td>
                    <td data-label="Provedor MX" className="px-4 py-3.5">
                      <MxBadge provider={l.mx_provider} />
                      {l.mx_host && (
                        <p className="mt-0.5 max-w-[180px] truncate text-[11px] text-muted">
                          {l.mx_host}
                        </p>
                      )}
                    </td>
                    <td data-label="Validação" className="px-4 py-3.5">
                      <Badge
                        variant={
                          l.validation_status === 'valid'
                            ? 'success'
                            : l.validation_status === 'invalid'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {leadLabels[l.validation_status] || l.validation_status}
                      </Badge>
                    </td>
                    <td data-label="Status" className="px-4 py-3.5">
                      <Badge
                        variant={
                          l.status === 'replied'
                            ? 'success'
                            : l.status === 'bounced' || l.status === 'unsubscribed'
                              ? 'danger'
                              : 'neutral'
                        }
                      >
                        {leadLabels[l.status] || l.status}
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
        title="Importar leads"
        subtitle="Separe por vírgula ou ponto e vírgula. A coluna opcional cnpj agrupa contatos da mesma empresa. Valide os e-mails para habilitar o envio."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleImport} className="space-y-4">
          <div>
            <label htmlFor="cliente-de-destino" className="mb-1 block text-xs font-semibold text-copy">
              Cliente de destino *
            </label>
            <select
              id="cliente-de-destino"
              required
              value={importClientId || selectedClientId || clients[0]?.id || ''}
              onChange={(e) => setImportClientId(e.target.value)}
              className="w-full border border-rule px-3 py-2 text-sm"
            >
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between">
            <label htmlFor="csv-file" className="text-xs font-semibold text-copy">
              Arquivo CSV
            </label>
            <button
              type="button"
              onClick={() => setCsvText(SAMPLE_CSV)}
              className="text-xs font-semibold text-accent hover:underline"
            >
              Preencher exemplo
            </button>
          </div>

          <input
            id="csv-file"
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileUpload}
            className="block w-full text-xs text-muted file:mr-3 file:border-0 file:bg-soft file:px-3 file:py-2 file:text-xs file:font-semibold file:text-accent hover:file:bg-line"
          />

          <textarea
            required
            rows={7}
            aria-label="Conteúdo do CSV"
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="email,first_name,last_name,company,role"
            className="w-full border border-rule p-3 font-mono text-xs focus:border-accent"
          />

          {importError && (
            <p role="alert" className="text-sm text-danger">
              {importError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setImportOpen(false)} className="btn secondary">
              Cancelar
            </button>
            <button type="submit" disabled={importing} className="btn disabled:opacity-60">
              <CheckCircle2 className="h-4 w-4" />
              {importing ? 'Classificando MX e importando...' : 'Importar leads'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Suppression List Modal */}
      <Modal
        open={suppOpen}
        onClose={() => setSuppOpen(false)}
        title="Lista de supressão"
        subtitle={selectedClientId ? "O bloqueio vale para o cliente selecionado. A lista inclui bloqueios gerais." : "O bloqueio vale para todos os clientes desta organização."}
      >
        <form onSubmit={addSuppression} className="mb-4 flex gap-2">
          <input
            type="email"
            required
            aria-label="E-mail a bloquear"
            value={suppEmail}
            onChange={(e) => setSuppEmail(e.target.value)}
            placeholder="bloquear@empresa.com.br"
            className="flex-1 border border-rule px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="bg-danger px-4 py-2 text-sm font-semibold text-white hover:bg-action"
          >
            Bloquear
          </button>
        </form>
        <div className="max-h-72 divide-y divide-line overflow-y-auto border border-line">
          {suppItems.length === 0 ? (
            <p className="p-6 text-center text-xs text-muted">Lista de supressão vazia.</p>
          ) : (
            suppItems.map((item) => (
              <div key={item.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                <span className="font-medium text-ink">{item.email} · {item.client_name || 'Todos os clientes'}</span>
                <Badge variant="danger">{item.reason}</Badge>
              </div>
            ))
          )}
        </div>
      </Modal>
    </div>
  );
}
