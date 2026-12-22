'use client';
import NewContact from '@/components/commercial/NewContact';
import { CompanyNav } from '@/components/SectionNav';

import React, { useEffect, useState } from 'react';
import { send, useData, useSettled } from '@/lib/data';
import { Ban, Search, ShieldCheck } from 'lucide-react';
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

export default function LeadsPage() {
  const { selectedClientId } = useClientScope();
  // Totals and blocks of one client never stay on the screen of another.
  return <Leads key={selectedClientId} />;
}

function Leads() {
  const { clients, selectedClientId, canManage } = useClientScope();
  const [search, setSearch] = useState('');
  const term = useSettled(search.trim());
  const [mxFilter, setMxFilter] = useState('');
  const [validation, setValidation] = useState('');
  const [page, turn] = useState(1);
  useEffect(() => turn(1), [term, mxFilter, validation, selectedClientId]);
  const qs = new URLSearchParams({ page: String(page) });
  if (selectedClientId) qs.set('clientId', selectedClientId);
  if (mxFilter) qs.set('mxProvider', mxFilter);
  if (validation) qs.set('validationStatus', validation);
  if (term) qs.set('q', term);
  const {
    data,
    error,
    reload: load,
  } = useData<{ leads: LeadRow[]; summary: LeadsSummary; more: boolean }>('/api/leads?' + qs);
  // Keep the totals on screen while the next result arrives.
  const [summary, setSummary] = useState<LeadsSummary | null>(null);
  useEffect(() => {
    if (data) setSummary(data.summary);
  }, [data]);
  const leads = data?.leads || [];

  const [add, show] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(location.search).get('import') === '1') location.replace('/imports');
  }, []);
  const [suppOpen, setSuppOpen] = useState(false);
  const [validating, setValidating] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const [suppEmail, setSuppEmail] = useState('');
  const blocks = useData<{
    items: Array<{
      id: string;
      email: string;
      client_name: string | null;
      reason: string;
      created_at: string;
    }>;
  }>(
    suppOpen ? '/api/leads/suppression' + (selectedClientId ? '?clientId=' + selectedClientId : '') : '',
  );
  const suppItems = blocks.data?.items || [];

  async function handleValidatePending() {
    if (
      !confirm(
        'Validar até 50 endereços de ' +
          (clients.find((c) => c.id === selectedClientId)?.name || 'todos os clientes') +
          '? Cada endereço usa uma validação. Contatos elegíveis podem entrar em fluxos ativos.',
      )
    )
      return;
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
        verified?: number;
        error?: string;
      };
      if (!res.ok) {
        setBanner(data.error || 'Não foi possível validar os contatos. Tente novamente.');
        return;
      }
      setBanner(
        !data.validated
          ? 'Nenhum endereço pendente.'
          : !data.verified
            ? 'O serviço de validação não respondeu. Os contatos continuam pendentes, tente de novo em alguns minutos.'
            : `${data.verified} endereços conferidos: ${data.validCount} válidos e ${data.invalidCount} inválidos.` +
              (data.verified < data.validated ? ' Alguns ficaram pendentes, valide de novo.' : ''),
      );
      await load();
    } catch {
      setBanner('Não foi possível validar os contatos. Tente novamente.');
    } finally {
      setValidating(false);
    }
  }

  async function addSuppression(e: React.FormEvent) {
    e.preventDefault();
    try {
      await send('/api/leads/suppression', 'POST', {
        email: suppEmail,
        clientId: selectedClientId || null,
        reason: 'manual',
      });
    } catch (e) {
      alert((e as Error).message);
      return;
    }
    setSuppEmail('');
    await blocks.reload();
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="page-title">Empresas</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button onClick={() => setSuppOpen(true)} className="btn secondary">
            <Ban className="h-4 w-4 text-danger" />
            Bloqueios
          </button>
          {canManage && (
            <button disabled={validating} onClick={handleValidatePending} className="btn secondary">
              <ShieldCheck className="h-4 w-4" />
              {validating ? 'Validando…' : 'Validar pendentes'}
            </button>
          )}
          <button className="btn" onClick={() => show(true)}>
            Adicionar contato
          </button>
        </div>
      </div>
      <CompanyNav />

      {banner && (
        <div className="border border-rule bg-soft px-4 py-3 text-sm font-medium text-ink">{banner}</div>
      )}

      {/* Summary Chips */}
      {summary && (
        <div className="metrics compact">
          <Metric label="Contatos" value={summary.total} />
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
        <select
          aria-label="Filtrar por validação"
          value={validation}
          onChange={(e) => setValidation(e.target.value)}
          className="border border-line bg-white px-3 py-2 text-sm text-copy"
        >
          <option value="">Todas as validações</option>
          {['valid', 'pending', 'invalid', 'risky', 'catch_all'].map((v) => (
            <option key={v} value={v}>
              {leadLabels[v]}
            </option>
          ))}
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
              {!data ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-muted">
                    {error ? (
                      <button className="text-danger" onClick={load}>
                        {error}
                      </button>
                    ) : (
                      'Carregando contatos…'
                    )}
                  </td>
                </tr>
              ) : leads.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-muted">
                    Nenhum contato encontrado.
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

      {data && (page > 1 || data.more) && (
        <div className="flex items-center justify-between text-sm">
          <button className="btn secondary" disabled={page === 1} onClick={() => turn(page - 1)}>
            Anterior
          </button>
          <span>Página {page}</span>
          <button className="btn secondary" disabled={!data.more} onClick={() => turn(page + 1)}>
            Próxima
          </button>
        </div>
      )}

      <Modal open={add} title="Adicionar contato" onClose={() => show(false)}>
        <NewContact
          key={selectedClientId}
          done={() => {
            show(false);
            setBanner('Contato adicionado. Valide o endereço antes do envio.');
            void load();
          }}
        />
      </Modal>
      {/* Suppression List Modal */}
      <Modal
        open={suppOpen}
        onClose={() => setSuppOpen(false)}
        title="Bloqueios"
        subtitle={
          selectedClientId
            ? 'O bloqueio vale para o cliente selecionado. A lista inclui bloqueios gerais.'
            : 'O bloqueio vale para todos os clientes desta organização.'
        }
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
        {suppItems.length >= 200 && (
          <p className="mb-2 text-xs text-muted">Mostrando os 200 bloqueios mais recentes.</p>
        )}
        <div className="max-h-72 divide-y divide-line overflow-y-auto border border-line">
          {!blocks.data ? (
            <p className="p-6 text-center text-xs text-muted">
              {blocks.error ? (
                <button className="text-danger" onClick={blocks.reload}>
                  {blocks.error}
                </button>
              ) : (
                'Carregando bloqueios…'
              )}
            </p>
          ) : suppItems.length === 0 ? (
            <p className="p-6 text-center text-xs text-muted">Nenhum endereço bloqueado.</p>
          ) : (
            suppItems.map((item) => (
              <div key={item.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                <span className="font-medium text-ink">
                  {item.email} · {item.client_name || 'Todos os clientes'}
                </span>
                <Badge variant="danger">{item.reason}</Badge>
              </div>
            ))
          )}
        </div>
      </Modal>
    </div>
  );
}
