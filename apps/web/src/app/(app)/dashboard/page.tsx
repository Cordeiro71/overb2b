'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Flame,
  Inbox,
  MailCheck,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { AiCategoryBadge, KpiCard, MxBadge } from '@/components/ui';

interface DashboardData {
  kpis: {
    sent30d: number;
    warmup30d: number;
    replies30d: number;
    interested30d: number;
    bounces30d: number;
    replyRate: number;
    bounceRate: number;
    totalClients: number;
    activeCampaigns: number;
    totalLeads: number;
  };
  mailboxes: {
    total: number;
    activeReady: number;
    warming: number;
    pausedBounce: number;
    avgDnsScore: number;
    dailyCapacity: number;
    sentToday: number;
  };
  chart: Array<{
    stat_date: string;
    emails_sent: number;
    warmup_sent: number;
    replies_received: number;
    bounces: number;
  }>;
  mxBreakdown: Array<{ mx_provider: string; total: number }>;
  hotThreads: Array<{
    id: string;
    contact_email: string;
    contact_name: string | null;
    subject: string;
    ai_category: string;
    ai_summary: string | null;
    client_name: string | null;
    last_message_at: string;
  }>;
}

export default function DashboardPage() {
  const { selectedClientId } = useClientScope();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = selectedClientId ? `?clientId=${selectedClientId}` : '';
    fetch(`/api/dashboard${qs}`)
      .then((r) => r.json())
      .then((d: DashboardData) => {
        if (active) setData(d);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedClientId]);

  if (loading || !data) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-56 animate-pulse rounded-lg bg-slate-200" />
        <div className="grid gap-4 md:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 animate-pulse rounded-xl bg-slate-200" />
          ))}
        </div>
      </div>
    );
  }

  const maxSent = Math.max(1, ...data.chart.map((c) => c.emails_sent + c.warmup_sent));
  const totalMxLeads = Math.max(1, data.mxBreakdown.reduce((acc, x) => acc + x.total, 0));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Visão Geral de Entregabilidade
          </h1>
          <p className="text-sm text-slate-500">
            Desempenho dos últimos 30 dias • {data.kpis.totalClients} cliente(s) •{' '}
            {data.kpis.activeCampaigns} campanha(s) ativa(s)
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/mailboxes"
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            + Conectar Caixa
          </Link>
          <Link
            href="/leads"
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            + Importar CSV
          </Link>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Disparos (30d)"
          value={data.kpis.sent30d.toLocaleString('pt-BR')}
          sublabel={`Hoje: ${data.mailboxes.sentToday} / ${data.mailboxes.dailyCapacity} cap. diária`}
          icon={<Send className="h-5 w-5" />}
        />
        <KpiCard
          label="Respostas & Taxa"
          value={`${data.kpis.replyRate}%`}
          sublabel={`${data.kpis.replies30d} respostas • ${data.kpis.interested30d} leads quentes`}
          icon={<Inbox className="h-5 w-5" />}
          tone="success"
        />
        <KpiCard
          label="Saúde DNS & Bounce"
          value={`${data.mailboxes.avgDnsScore}/100`}
          sublabel={`Taxa de bounce: ${data.kpis.bounceRate}% (limite 2%)`}
          icon={
            data.kpis.bounceRate >= 2 ? (
              <AlertTriangle className="h-5 w-5" />
            ) : (
              <ShieldCheck className="h-5 w-5" />
            )
          }
          tone={data.kpis.bounceRate >= 2 ? 'danger' : 'success'}
        />
        <KpiCard
          label="Caixas & Warmup"
          value={`${data.mailboxes.activeReady} / ${data.mailboxes.total}`}
          sublabel={`${data.mailboxes.warming} aquecendo • ${data.kpis.warmup30d} warmups (30d)`}
          icon={<Flame className="h-5 w-5" />}
          tone="warning"
        />
      </div>

      {/* Charts + MX Breakdown */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Daily Activity Bar Chart */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Volume Diário: Cold Email vs. Warmup
              </h2>
              <p className="text-xs text-slate-500">Últimos 14 dias</p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-indigo-600" /> Cold Emails
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-amber-400" /> Warmup
              </span>
            </div>
          </div>

          {data.chart.length === 0 ? (
            <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-400">
              Nenhum disparo registrado ainda. Ative uma campanha ou conecte uma caixa.
            </div>
          ) : (
            <div className="flex h-52 items-end gap-2 pt-4">
              {data.chart.map((point) => {
                const coldH = Math.round((point.emails_sent / maxSent) * 100);
                const warmH = Math.round((point.warmup_sent / maxSent) * 100);
                return (
                  <div key={point.stat_date} className="flex flex-1 flex-col items-center gap-2">
                    <div
                      className="flex h-40 w-full max-w-[36px] flex-col justify-end gap-0.5"
                      title={`${point.stat_date}: ${point.emails_sent} cold, ${point.warmup_sent} warmup, ${point.replies_received} respostas`}
                    >
                      <div
                        className="w-full rounded-t-sm bg-amber-400/90 transition-all"
                        style={{ height: `${Math.max(warmH, point.warmup_sent > 0 ? 4 : 0)}%` }}
                      />
                      <div
                        className="w-full rounded-b-sm bg-indigo-600 transition-all"
                        style={{ height: `${Math.max(coldH, point.emails_sent > 0 ? 6 : 0)}%` }}
                      />
                    </div>
                    <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                      {point.stat_date}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* MX Routing Breakdown */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Roteamento MX (Leads)</h2>
              <p className="text-xs text-slate-500">ESP Matching automático da base</p>
            </div>
            <MailCheck className="h-5 w-5 text-indigo-600" />
          </div>

          {data.mxBreakdown.length === 0 ? (
            <p className="text-sm text-slate-400">
              Importe leads para mapear provedores MX (Google, Microsoft 365, BR).
            </p>
          ) : (
            <div className="space-y-4">
              {data.mxBreakdown.map((item) => {
                const pct = Math.round((item.total / totalMxLeads) * 100);
                return (
                  <div key={item.mx_provider} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <MxBadge provider={item.mx_provider} />
                      <span className="font-semibold text-slate-700 tabular-nums">
                        {item.total} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full ${
                          item.mx_provider === 'google'
                            ? 'bg-blue-500'
                            : item.mx_provider === 'microsoft'
                              ? 'bg-indigo-600'
                              : 'bg-slate-400'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="mt-6 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
            <strong>Dica de entregabilidade:</strong> mantenha caixas Microsoft 365 ativas para
            leads com MX Outlook/O365 e caixas Google para leads Gmail/Workspace.
          </div>
        </div>
      </div>

      {/* Hot Leads from Unibox */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-emerald-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Leads Quentes Detectados pela IA (Unibox)
            </h2>
          </div>
          <Link
            href="/unibox"
            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
          >
            Abrir Unibox completa <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {data.hotThreads.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">
            Nenhuma resposta quente ainda. Assim que chegarem respostas via IMAP, a IA classificará aqui.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.hotThreads.map((t) => (
              <Link
                key={t.id}
                href={`/unibox?threadId=${t.id}`}
                className="flex flex-wrap items-center justify-between gap-3 py-3.5 transition-colors hover:bg-slate-50/80 px-2 rounded-lg"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-slate-900">
                      {t.contact_name || t.contact_email}
                    </span>
                    <AiCategoryBadge category={t.ai_category} />
                    {t.client_name && (
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                        {t.client_name}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-slate-600">
                    {t.ai_summary || t.subject}
                  </p>
                </div>
                <span className="text-xs font-medium text-indigo-600">Responder →</span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
