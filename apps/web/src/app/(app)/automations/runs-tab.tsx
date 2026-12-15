'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { RefreshCw, XCircle } from 'lucide-react';
import { Badge, MxBadge } from '@/components/ui';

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
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/automations/${automationId}/runs?filter=${filter}`);
      const data = (await res.json()) as { runs: RunRow[] };
      setRuns(data.runs || []);
    } finally {
      setLoading(false);
    }
  }, [automationId, filter]);

  useEffect(() => {
    load();
  }, [load]);

  async function cancelRun(runId: string) {
    if (!confirm('Remover este lead da sequência ativa?')) return;
    await fetch(`/api/automations/${automationId}/runs?runId=${runId}`, { method: 'DELETE' });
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
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                filter === f.id
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Atualizar
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">Lead & Empresa</th>
                <th className="px-4 py-3">MX / Caixa</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Bloco Atual / Resultado</th>
                <th className="px-4 py-3">Entrou em</th>
                <th className="px-5 py-3 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-slate-400">
                    Carregando execuções...
                  </td>
                </tr>
              ) : runs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-400">
                    Nenhum lead neste filtro. Clique em <strong>Inscrever Leads</strong> no topo para iniciar.
                  </td>
                </tr>
              ) : (
                runs.map((r) => {
                  const isOpen = r.status === 'active' || r.status === 'waiting';
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3">
                        <p className="font-semibold text-slate-900">
                          {[r.first_name, r.last_name].filter(Boolean).join(' ') || r.email}
                        </p>
                        <p className="text-xs text-slate-500">
                          {r.email} {r.company ? `• ${r.company}` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <MxBadge provider={r.mx_provider} />
                        {r.mailbox_email && (
                          <p className="mt-0.5 text-[11px] text-slate-500">{r.mailbox_email}</p>
                        )}
                      </td>
                      <td className="px-4 py-3">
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
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {isOpen && r.current_node_id ? (
                          <div>
                            <p className="font-semibold">{nodeName(r.current_node_id)}</p>
                            {r.wait_until && (
                              <p className="text-[11px] text-slate-400">
                                Próximo passo: {new Date(r.wait_until).toLocaleString('pt-BR')}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500">{r.exit_reason || 'Finalizado'}</span>
                        )}
                        {r.last_error && (
                          <p className="mt-0.5 text-[11px] text-rose-600">{r.last_error}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {new Date(r.entered_at).toLocaleString('pt-BR')}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {isOpen && (
                          <button
                            onClick={() => cancelRun(r.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100"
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
