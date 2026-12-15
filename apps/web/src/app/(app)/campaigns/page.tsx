'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  Pause,
  Play,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { Badge } from '@/components/ui';

interface CampaignRow {
  id: string;
  client_name: string;
  name: string;
  status: string;
  mx_routing_enabled: boolean;
  plain_text_only: boolean;
  min_delay_minutes: number;
  max_delay_minutes: number;
  send_window_start: string;
  send_window_end: string;
  step_count: number;
  mailbox_count: number;
  total_enrolled: number;
  active_leads: number;
  replied_leads: number;
  bounced_leads: number;
}

export default function CampaignsPage() {
  const { selectedClientId } = useClientScope();
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = selectedClientId ? `?clientId=${selectedClientId}` : '';
      const res = await fetch(`/api/campaigns${qs}`);
      const data = (await res.json()) as { campaigns: CampaignRow[] };
      setCampaigns(data.campaigns || []);
    } finally {
      setLoading(false);
    }
  }, [selectedClientId]);

  useEffect(() => {
    load();
  }, [load]);

  async function toggleStatus(c: CampaignRow) {
    const nextStatus = c.status === 'active' ? 'paused' : 'active';
    await fetch(`/api/campaigns/${c.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    await load();
  }

  async function enrollValidLeads(id: string) {
    const res = await fetch(`/api/campaigns/${id}/enroll`, { method: 'POST' });
    const data = (await res.json()) as { enrolled?: number };
    setBanner(`${data.enrolled || 0} novo(s) lead(s) válidos inscritos na fila da campanha.`);
    await load();
  }

  async function deleteCampaign(id: string) {
    if (!confirm('Excluir esta campanha?')) return;
    await fetch(`/api/campaigns/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Campanhas & Cadências</h1>
          <p className="text-sm text-slate-500">
            Envios humanizados em plain-text, rotação de caixas, jitter aleatório e ESP Matching (MX Routing).
          </p>
        </div>
        <Link
          href="/campaigns/new"
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          <Plus className="h-4 w-4" />
          Nova Campanha
        </Link>
      </div>

      {banner && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {banner}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-32 animate-pulse rounded-xl bg-slate-200" />
          ))}
        </div>
      ) : campaigns.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <Send className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-semibold text-slate-700">Nenhuma campanha criada ainda</p>
          <p className="mt-1 text-xs text-slate-500">
            Crie sua primeira cadência com Spintax e MX Routing automático.
          </p>
          <Link
            href="/campaigns/new"
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" /> Criar Campanha
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {campaigns.map((c) => {
            const replyRate =
              c.total_enrolled > 0
                ? ((c.replied_leads / c.total_enrolled) * 100).toFixed(1)
                : '0.0';
            return (
              <div
                key={c.id}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-indigo-200"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">{c.name}</h3>
                      <Badge
                        variant={
                          c.status === 'active'
                            ? 'success'
                            : c.status === 'paused'
                              ? 'warning'
                              : 'neutral'
                        }
                      >
                        {c.status === 'active'
                          ? 'Ativa'
                          : c.status === 'paused'
                            ? 'Pausada'
                            : c.status === 'draft'
                              ? 'Rascunho'
                              : 'Concluída'}
                      </Badge>
                      <Badge variant="neutral">{c.client_name}</Badge>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      {c.mx_routing_enabled && (
                        <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
                          <Sparkles className="h-3 w-3" /> MX Routing ON
                        </span>
                      )}
                      {c.plain_text_only && (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
                          <ShieldCheck className="h-3 w-3" /> Plain-Text Puro
                        </span>
                      )}
                      <span>
                        Jitter: {c.min_delay_minutes}–{c.max_delay_minutes} min • Janela:{' '}
                        {c.send_window_start}–{c.send_window_end}
                      </span>
                      <span>
                        • {c.step_count} passo(s) • {c.mailbox_count} caixa(s)
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => enrollValidLeads(c.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      title="Inscrever novos leads válidos do cliente"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Inscrever Leads
                    </button>
                    <button
                      onClick={() => toggleStatus(c)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white ${
                        c.status === 'active'
                          ? 'bg-amber-500 hover:bg-amber-600'
                          : 'bg-emerald-600 hover:bg-emerald-700'
                      }`}
                    >
                      {c.status === 'active' ? (
                        <>
                          <Pause className="h-3.5 w-3.5" /> Pausar
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" /> Ativar
                        </>
                      )}
                    </button>
                    <button
                      onClick={() => deleteCampaign(c.id)}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-4 gap-3 rounded-lg bg-slate-50 p-3 text-center text-xs">
                  <div>
                    <p className="text-slate-500">Inscritos</p>
                    <p className="mt-0.5 text-base font-bold text-slate-900 tabular-nums">
                      {c.total_enrolled}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Na Fila / Ativos</p>
                    <p className="mt-0.5 text-base font-bold text-indigo-700 tabular-nums">
                      {c.active_leads}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Respostas</p>
                    <p className="mt-0.5 text-base font-bold text-emerald-700 tabular-nums">
                      {c.replied_leads} ({replyRate}%)
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Bounces</p>
                    <p className="mt-0.5 text-base font-bold text-rose-600 tabular-nums">
                      {c.bounced_leads}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
