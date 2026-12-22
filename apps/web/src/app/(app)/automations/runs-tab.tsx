'use client';

import React, { useState } from 'react';
import { RefreshCw, XCircle } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { Badge, MxBadge } from '@/components/ui';
import { send, useData } from '@/lib/data';

interface RunRow {
  id: string;
  lead_id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  mx_provider: string;
  mailbox_email: string | null;
  status: string;
  outcome: string;
  exit_reason: string | null;
  current_node_id: string | null;
  waiting_for_reply: boolean;
  wait_until: string | null;
  entered_at: string;
  finished_at: string | null;
  last_error: string | null;
}

const FILTERS = [
  { id: 'all', label: 'Todos' },
  { id: 'open', label: 'No fluxo' },
  { id: 'completed', label: 'Concluídos' },
  { id: 'exited', label: 'Saíram / Erro' },
];

export function RunsTab({
  automationId,
  nodeName,
}: {
  automationId: string;
  nodeName: (id: string) => string;
}) {
  const [filter, setFilter] = useState('all');
  const { canManage } = useClientScope();
  const { data, error, reload: load } = useData<{ runs: RunRow[] }>(
    `/api/automations/${automationId}/runs?filter=${filter}`,
  );
  const runs = data?.runs || [];
  const [notice, warn] = useState('');

  async function cancelRun(runId: string) {
    if (!confirm('Remover este lead da sequência ativa?')) return;
    warn('');
    try {
      await send(`/api/automations/${automationId}/runs?runId=${runId}`, 'DELETE');
    } catch (e) {
      warn((e as Error).message);
    }
    await load();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 text-xs font-semibold ${
                filter === f.id
                  ? 'bg-ink text-white'
                  : 'border border-line bg-white text-copy hover:bg-canvas'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-1.5 border border-line bg-white px-3 py-1.5 text-xs font-semibold text-copy hover:bg-canvas"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Atualizar
        </button>
      </div>

      {notice && (
        <p role="alert" className="text-sm text-danger">
          {notice}
        </p>
      )}
      {runs.length >= 150 && (
        <p className="text-xs text-muted">Mostrando as 150 entradas mais recentes.</p>
      )}
      <div className="data-table">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-canvas text-xs font-semibold uppercase text-muted">
              <tr>
                <th className="px-5 py-3">Lead & Empresa</th>
                <th className="px-4 py-3">MX / Caixa</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Bloco Atual / Resultado</th>
                <th className="px-4 py-3">Entrou em</th>
                <th className="px-5 py-3 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {!data ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-muted">
                    {error ? (
                      <button className="text-danger" onClick={load}>
                        {error}
                      </button>
                    ) : (
                      'Carregando contatos…'
                    )}
                  </td>
                </tr>
              ) : runs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-muted">
                    Nenhum lead neste filtro. Clique em <strong>Inscrever Leads</strong> no topo para
                    iniciar.
                  </td>
                </tr>
              ) : (
                runs.map((r) => {
                  const isOpen = r.status === 'active' || r.status === 'waiting';
                  return (
                    <tr key={r.id} className="hover:bg-canvas/70">
                      <td data-label="Lead & Empresa" className="px-5 py-3">
                        <p className="font-semibold text-ink">
                          {[r.first_name, r.last_name].filter(Boolean).join(' ') || r.email}
                        </p>
                        <p className="text-xs text-muted">
                          {r.email} {r.company ? `• ${r.company}` : ''}
                        </p>
                      </td>
                      <td data-label="MX / Caixa" className="px-4 py-3">
                        <MxBadge provider={r.mx_provider} />
                        {r.mailbox_email && (
                          <p className="mt-0.5 text-[11px] text-muted">{r.mailbox_email}</p>
                        )}
                      </td>
                      <td data-label="Status" className="px-4 py-3">
                        <Badge
                          variant={
                            r.outcome === 'goal' || r.outcome === 'replied'
                              ? 'success'
                              : r.status === 'waiting'
                                ? 'warning'
                                : r.status === 'active'
                                  ? 'info'
                                  : r.outcome === 'bounced'
                                    ? 'danger'
                                    : 'neutral'
                          }
                        >
                          {r.outcome === 'goal'
                            ? 'Meta Alcançada'
                            : r.outcome === 'replied'
                              ? 'Respondeu'
                              : r.status === 'waiting'
                                ? r.waiting_for_reply
                                  ? 'Aguardando Resposta'
                                  : 'Em Espera'
                                : r.status === 'active'
                                  ? 'Ativo'
                                  : r.status === 'completed'
                                    ? 'Concluído'
                                    : r.outcome}
                        </Badge>
                      </td>
                      <td data-label="Bloco Atual / Resultado" className="px-4 py-3 text-xs text-copy">
                        {isOpen && r.current_node_id ? (
                          <div>
                            <p className="font-semibold">{nodeName(r.current_node_id)}</p>
                            {r.wait_until && (
                              <p className="text-[11px] text-muted">
                                Próximo passo: {new Date(r.wait_until).toLocaleString('pt-BR')}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted">{r.exit_reason || 'Finalizado'}</span>
                        )}
                        {r.last_error && (
                          <p className="mt-0.5 text-[11px] text-danger">{r.last_error}</p>
                        )}
                      </td>
                      <td data-label="Entrou em" className="px-4 py-3 text-xs text-muted">
                        {new Date(r.entered_at).toLocaleString('pt-BR')}
                      </td>
                      <td data-label="Ação" className="px-5 py-3 text-right">
                        {isOpen && canManage && (
                          <button
                            onClick={() => cancelRun(r.id)}
                            className="inline-flex items-center gap-1 border border-line bg-negative px-2.5 py-1 text-xs font-medium text-danger hover:bg-negative"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Parar
                          </button>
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
    </div>
  );
}
